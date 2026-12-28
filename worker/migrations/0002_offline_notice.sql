-- a row means Telegram was told this device is offline; deleted once its return is announced
CREATE TABLE offline_notice (
  device TEXT    PRIMARY KEY,
  since  INTEGER NOT NULL     -- unix s, the last_seen that the offline message was about
);
