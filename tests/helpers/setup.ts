import { DatabaseSync } from "node:sqlite";

/**
 * The app waits for the disk after every change, so that nothing is lost in a power cut. The databases of the tests are
 * thrown away, and waiting made tests with many of them run out of time on a busy computer. Everything else stays the same.
 */
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql: string) {
  return exec.call(this, sql.replace("PRAGMA synchronous = FULL", "PRAGMA synchronous = OFF"));
};
