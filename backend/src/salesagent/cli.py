"""Database commands: ``scripts\\migrate.ps1`` (status) and ``scripts\\migrate.ps1 migrate``."""

from __future__ import annotations

import sys

from salesagent.config import get_settings
from salesagent.main import MODULES
from salesagent.persistence import Database


def main(argv: list[str]) -> int:
    command = argv[0] if argv else "status"
    db = Database(get_settings().database_url)
    if command == "migrate":
        applied = db.migrate(MODULES)
        print("\n".join(f"applied {line}" for line in applied) or "Already up to date.")
    elif command == "status":
        print(f"{'module':<20}{'database':>9}{'code':>6}")
        for row in db.migration_status(MODULES):
            note = "" if row["database"] == row["code"] else "  <- pending"
            print(f"{row['module']:<20}{row['database']!s:>9}{row['code']!s:>6}{note}")
    else:
        print("Usage: status | migrate")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
