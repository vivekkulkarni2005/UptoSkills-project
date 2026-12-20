const test = require("node:test");
const assert = require("node:assert/strict");
const { PGlite } = require("@electric-sql/pglite");
const { countOpenedEmails } = require("../services/emailAnalytics");

test("analytics counts each sent email once for an open, click or reply within its organization", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  // Execute the actual Prisma tagged query against an isolated PostgreSQL database.
  const prisma = {
    async $queryRaw(parts, orgId) {
      return (await db.query(parts.join("$1"), [orgId])).rows;
    },
  };
  await db.exec(`
    CREATE TABLE email_events ("orgId" integer, "messageId" text, type text);
    INSERT INTO email_events VALUES
      (1,'pixel','SENT'), (1,'pixel','OPENED'),
      (1,'click','SENT'), (1,'click','CLICKED'),
      (1,'reply','SENT'), (1,'reply','REPLIED'),
      (1,'multi','SENT'), (1,'multi','OPENED'), (1,'multi','OPENED'),
      (1,'multi','CLICKED'), (1,'multi','REPLIED'),
      (1,'quiet','SENT'), (1,'quiet','DELIVERED'), (2,'quiet','CLICKED'),
      (1,'orphan','OPENED'), (1,NULL,'SENT'), (1,NULL,'OPENED'),
      (1,'','SENT'), (1,'','REPLIED'),
      (2,'other','SENT'), (2,'other','REPLIED');
  `);
  assert.equal(await countOpenedEmails(prisma, 1), 4);
  assert.equal(await countOpenedEmails(prisma, 2), 1);
  assert.equal(await countOpenedEmails(prisma, 3), 0);
});
