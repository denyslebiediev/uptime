#!/bin/bash
# Connects the Telegram bot: finds your chat, sends a test message, stores both Worker secrets. Needs a real terminal.
set -euo pipefail
cd "$(dirname "$0")/.."

npx wrangler whoami > /dev/null 2>&1 || npx wrangler login

read -rsp 'Paste the bot token from @BotFather (it stays hidden), then press Enter: ' token; echo
[[ $token =~ ^[0-9]+:[A-Za-z0-9_-]+$ ]] || { echo 'That is not a bot token. It looks like 123456789:AAE...' >&2; exit 1; }

# tg METHOD JS [CURL_ARG...]: prints the JS expression over the result `r`; curl reads the URL from stdin, so the token never shows in the process list
tg() {
  local method=$1 js=$2; shift 2
  curl -sS --max-time 20 "$@" -K - <<< "url = \"https://api.telegram.org/bot$token/$method\"" | node -e '
    const b = JSON.parse(require("fs").readFileSync(0))
    if (!b.ok) { console.error("Telegram: " + b.description); process.exit(1) }
    console.log(new Function("r", "return " + process.argv[1])(b.result) ?? "")' "$js"
}

bot=$(tg getMe r.username)
chat=''
while [ -z "$chat" ]; do
  read -rp "Open https://t.me/$bot on your iPhone, tap Start, then press Enter here: "
  chat=$(tg getUpdates 'r.findLast(u => u.message)?.message.chat.id')
  [ -n "$chat" ] || echo 'No message from you yet. Send the bot any text and try again.'
done

tg sendMessage '""' --data-urlencode "chat_id=$chat" --data-urlencode 'text=✅ Сповіщення про світло підключено.' > /dev/null
read -rp 'A test message is on your iPhone. Press Enter to save, or Ctrl-C if it did not arrive: '
printf '{"TELEGRAM_BOT_TOKEN":"%s","TELEGRAM_CHAT_ID":"%s"}' "$token" "$chat" | npx wrangler secret bulk
