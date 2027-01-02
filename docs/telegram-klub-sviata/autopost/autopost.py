"""Публікує один пост за розкладом. Лише стандартна бібліотека.
SCHEDULE: cron-рядок GitHub; SLOT: ручний запуск (12/16/19); DRY_RUN=1: лише показати."""
import datetime as dt, json, os, sys, time, urllib.error, urllib.request
from zoneinfo import ZoneInfo
from posts import POSTS, START
TZ = ZoneInfo("Europe/Kyiv"); SLOTS = (12, 16, 19)

def slot_for(cron, now):
    """Cron іде в UTC за 20 хв до поста; зайвий (літній/зимовий) запуск дає None."""
    hour = int(cron.split()[1]) + 1 + int(now.utcoffset().total_seconds() // 3600)
    return hour if hour in SLOTS else None

def pick(day, slot):
    i = (day - dt.date.fromisoformat(START)).days * 3 + SLOTS.index(slot)
    if i >= len(POSTS): sys.exit("Черга постів закінчилась, треба додати нові.")
    return POSTS[i] if i >= 0 else None

def send(text):
    url = f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}/sendMessage"
    data = json.dumps({"chat_id": os.environ["TELEGRAM_CHANNEL"], "text": text}).encode()
    try:
        urllib.request.urlopen(urllib.request.Request(url, data, {"Content-Type": "application/json"}), timeout=30)
    except urllib.error.HTTPError as e:
        sys.exit(f"Telegram: {e.code} {e.read().decode()}")

def main():
    now = dt.datetime.now(TZ); cron = os.environ.get("SCHEDULE")
    if not START: return print("START не задано, автопостинг вимкнено.")
    slot = slot_for(cron, now) if cron else int(os.environ["SLOT"])
    if slot is None: return print("Запуск для іншого сезону, пропускаю.")
    text = pick(now.date(), slot)
    if text is None: return print("Дата старту ще не настала.")
    if os.environ.get("DRY_RUN") == "1": return print(text)
    if cron:
        wait = (now.replace(hour=slot, minute=0, second=0, microsecond=0) - now).total_seconds()
        time.sleep(max(0, min(wait, 1500)))
    send(text); print("Опубліковано.")

if __name__ == "__main__": main()
