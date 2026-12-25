"""Keep the suite offline and away from the real database."""

import os
import tempfile

os.environ["FEED_ENABLED"] = "0"
os.environ["ADMS_DB_PATH"] = os.path.join(tempfile.mkdtemp(prefix="adms-test-"), "test.sqlite3")
