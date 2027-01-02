"""Teaches the model of habits, see src/analysis/habits.js.

First: npm run study -- habits 74. Then: pip install numpy lightgbm, and python cli/habits.py [folder, data/study by default].
It tests the model blindly, every year by what was known before it, and writes src/knowledge/habits.js.
"""
import json, sys
import lightgbm as lgb
import numpy as np
from payouts import BEST, PAYOUTS

FOLDER = sys.argv[1] if len(sys.argv) > 1 else 'data/study'
NAMES = ['pair', 'frankfurt_60', 'frankfurt_250', 'new_york_60', 'new_york_250']
TREES = 150
BLIND = (2022, 2023, 2024, 2025, 2026)

about = json.load(open(f'{FOLDER}/habits.json'))
pairs = list(about['pairs'])
x = np.fromfile(f'{FOLDER}/habits.x', '<f4').reshape(-1, len(NAMES))
y = np.fromfile(f'{FOLDER}/habits.y', 'i1').reshape(-1, 2)
t = np.fromfile(f'{FOLDER}/habits.t', '<i4')
pay = np.array([PAYOUTS[pair] / 100 for pair in pairs])[x[:, 0].astype(int)]
year = t.astype('datetime64[m]').astype('datetime64[Y]').astype(int) + 1970


def learn(rows):
    """The clearer a habit, the better its chance can only be: the model may not say otherwise. It is not told the pair."""
    options = dict(objective='binary', learning_rate=0.05, num_leaves=7, min_data_in_leaf=1000, feature_fraction=0.7, bagging_fraction=0.6, bagging_freq=1, lambda_l2=50, max_bin=127, num_threads=4, verbose=-1, seed=7, monotone_constraints=[0, 1, 1, 1, 1])
    known = x[rows].copy()
    known[:, 0] = 0
    return lgb.train(options, lgb.Dataset(known, y[rows, 0] > 0, feature_name=NAMES), TREES)


def trades(chance, mask, least):
    """What one person would have opened: the pair that promises most at every minute."""
    i = np.flatnonzero(mask & (chance >= least) & (chance * (1 + pay) >= 1.02) & (pay >= BEST))
    i = i[np.lexsort((-(chance * (1 + pay))[i], t[i]))]
    return i[np.r_[True, np.diff(t[i]) > 0]]


def describe(name, i, chance):
    won = y[i, 0] > 0
    money = np.where(won, pay[i], -1)
    years = ' '.join(f'{one}: {100 * won[year[i] == one].mean():.1f}% of {(year[i] == one).sum()}' for one in np.unique(year[i]))
    print(f'{name}: {len(i)} trades, promised {100 * chance[i].mean():.1f}%, won {100 * won.mean():.1f}%, profit {100 * money.mean():+.1f}% of a stake; {years}', flush=True)


if __name__ == '__main__':
    blind = np.full(len(t), np.nan)
    for one in BLIND:
        blind[year == one] = learn(np.flatnonzero(year < one)).predict(x[year == one] * [0, 1, 1, 1, 1])
    np.save(f'{FOLDER}/habits.blind.npy', blind)
    for least in (0.58, 0.6, 0.62, 0.65, 0.7):
        describe(f'from {100 * least:.0f}%', trades(blind, np.isfinite(blind), least), blind)

    model = learn(np.arange(len(t)))

    def pack(node):
        if 'leaf_value' in node:
            return round(node['leaf_value'], 5)
        return [node['split_feature'], float(f"{node['threshold']:.5g}"), pack(node['left_child']), pack(node['right_child'])]

    trees = [pack(tree['tree_structure']) for tree in model.dump_model()['tree_info']]
    lines = ',\n'.join('    ' + json.dumps(tree, separators=(',', ':')) for tree in trees)
    memories = ',\n'.join(f'    {pair}: {json.dumps(memory, separators=(",", ":"))}' for pair, memory in about['pairs'].items())
    with open('src/knowledge/habits.js', 'w') as file:
        file.write(f"""// Minutes of the day at which real pairs keep going the same way, see src/analysis/habits.js. Made by cli/study.js and cli/habits.py.
// trees: how likely a habit is to work once more, put together like those of recoil.js.
// pairs: what the memory of every pair held at the end of the study, see pack(); the bot goes on learning from there.
export const HABITS = {{
  from: {about['from']},
  until: {about['until']},
  trees: [
{lines}
  ],
  pairs: {{
{memories}
  }},
}};
""")
