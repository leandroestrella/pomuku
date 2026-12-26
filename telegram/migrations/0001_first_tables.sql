-- telegram's deliveries already seen, so one sent again does nothing
CREATE TABLE updates (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL
);

-- what the bot has shown and is waiting for an answer to; a row goes once it's answered, or after a week
CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  person INTEGER NOT NULL,
  message INTEGER,
  state TEXT NOT NULL,
  at TEXT NOT NULL,
  data TEXT NOT NULL
);

CREATE INDEX proposals_by_message ON proposals (person, message);
