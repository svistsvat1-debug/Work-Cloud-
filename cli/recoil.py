"""Teaches the model of the recoil, see src/analysis/recoil.js.

First: npm run study -- recoil 74. Then: pip install numpy lightgbm, and python cli/recoil.py [folder, data/study by default].
It tests the model blindly, every year by what was known before it, and writes src/knowledge/recoil.js.
"""
import json, sys, time
import lightgbm as lgb
import numpy as np

FOLDER = sys.argv[1] if len(sys.argv) > 1 else 'data/study'
TREES, LEAVES = 200, 15
BLIND = (2024, 2025, 2026)
# Usual payouts of the broker in per cent; a pair below BEST is not worth opening.
PAYOUTS = dict(CADCHF=83, GBPCHF=83, USDJPY=83, EURUSD=82, AUDJPY=82, USDCHF=78, GBPCAD=73, AUDUSD=73, EURJPY=68, GBPAUD=68, USDCAD=68, AUDCAD=66, EURCHF=63, EURGBP=63, GBPJPY=63, GBPUSD=61, AUDCHF=61, CADJPY=58, CHFJPY=35)
BEST = 0.7
LASTS = 5  # minutes

about = json.load(open(f'{FOLDER}/recoil.json'))
names, pairs = about['features'], about['pairs']
x = np.fromfile(f'{FOLDER}/recoil.x', '<f4').reshape(-1, len(names))
y = np.fromfile(f'{FOLDER}/recoil.y', 'i1').reshape(-1, 2)
t = np.fromfile(f'{FOLDER}/recoil.t', '<i4')
order = np.argsort(t, kind='stable')
x, y, t = x[order], y[order], t[order]
pay = np.array([PAYOUTS[pair] / 100 for pair in pairs])[x[:, 0].astype(int)]
decided = (y != 0).sum(1)
target = np.where(decided > 0, (y > 0).sum(1) / np.maximum(decided, 1), np.nan)  # half of it as if opened at once, half a minute late
year = t.astype('datetime64[m]').astype('datetime64[Y]').astype(int) + 1970


def learn(rows, trees=TREES):
    rows = rows[np.isfinite(target[rows])]
    options = dict(objective='cross_entropy', learning_rate=0.08, num_leaves=LEAVES, min_data_in_leaf=3000, feature_fraction=0.5, bagging_fraction=0.5, bagging_freq=1, lambda_l2=20, max_bin=127, num_threads=4, verbose=-1, seed=7)
    return lgb.train(options, lgb.Dataset(x[rows], target[rows], feature_name=names, categorical_feature=['pair']), trees)


def trades(chance, mask, least):
    """What one person would have opened: the pair that promises most, and the next one only after it has closed."""
    i = np.flatnonzero(mask & (chance >= least) & (chance * (1 + pay) >= 1.02) & (pay >= BEST))
    i = i[np.lexsort((-(chance * (1 + pay))[i], t[i]))]
    chosen, free = [], 0
    for j in i:
        if t[j] >= free:
            chosen.append(j)
            free = t[j] + LASTS
    return np.array(chosen, int)


def describe(name, i, chance):
    won = [(y[i, late] > 0)[y[i, late] != 0].mean() for late in (0, 1)]
    money = [np.where(y[i, late] > 0, pay[i], np.where(y[i, late] < 0, -1, 0)) for late in (0, 1)]
    years = ' '.join(f'{one}: {100 * (y[i, 0] > 0)[(year[i] == one) & (y[i, 0] != 0)].mean():.1f}% of {(year[i] == one).sum()}' for one in np.unique(year[i]))
    print(f'{name}: {len(i)} trades, promised {100 * chance[i].mean():.1f}%, won {100 * won[0]:.1f}%, a minute late {100 * won[1]:.1f}%, profit {100 * money[0].mean():+.1f}% / {100 * money[1].mean():+.1f}% of a stake; {years}', flush=True)


if __name__ == '__main__':
    blind = np.full(len(t), np.nan)
    for one in BLIND:
        begin, rows = time.time(), np.flatnonzero(year == one)
        blind[rows] = learn(np.flatnonzero(year < one)).predict(x[rows])
        print(f'{one}: {time.time() - begin:.0f} s', flush=True)
    np.save(f'{FOLDER}/recoil.blind.npy', blind)
    known = np.isfinite(blind)
    for least in (0.56, 0.58, 0.6, 0.62, 0.65):
        describe(f'from {100 * least:.0f}%', trades(blind, known, least), blind)

    model = learn(np.arange(len(t)))
    model.save_model(f'{FOLDER}/recoil.txt')

    def pack(node):
        if 'leaf_value' in node:
            return round(node['leaf_value'], 5)
        if node['decision_type'] == '==':
            border = sum(1 << int(pair) for pair in node['threshold'].split('||'))
        else:
            border = float(f"{node['threshold']:.5g}")
        return [node['split_feature'], border, pack(node['left_child']), pack(node['right_child'])]

    trees = [pack(tree['tree_structure']) for tree in model.dump_model()['tree_info']]
    lines = ',\n'.join('    ' + json.dumps(tree, separators=(',', ':')) for tree in trees)
    digits = ', '.join(f'{pair}: {digit}' for pair, digit in zip(pairs, about['digits']))
    with open('src/knowledge/recoil.js', 'w') as file:
        file.write(f"""// What makes the price come back after a jump, see src/analysis/recoil.js. Made by cli/recoil.py from every jump of these pairs.
// pairs: the digits of their prices; the number of a pair in the trees is its place in this list.
// trees: a leaf is a number, and all of them together make the log-odds; a branch is [number of a feature, border, where to go
// when the feature is not above the border, where otherwise]. The border of the pair is a set of pairs, one bit for each.
export const RECOIL = {{
  from: {about['from']},
  until: {about['until']},
  pairs: {{ {digits} }},
  trees: [
{lines}
  ],
}};
""")
