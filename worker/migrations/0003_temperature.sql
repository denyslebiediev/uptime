-- one row per device and half hour, holding the last reading in it
CREATE TABLE temperature (
  device TEXT    NOT NULL,
  slot   INTEGER NOT NULL,   -- unix s, start of the half hour
  at     INTEGER NOT NULL,   -- unix s, Worker receive time
  c      INTEGER NOT NULL,   -- hundredths of a degree Celsius
  PRIMARY KEY (device, slot)
) WITHOUT ROWID;
