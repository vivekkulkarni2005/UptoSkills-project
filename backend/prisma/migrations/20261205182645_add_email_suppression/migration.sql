-- CreateEnum
CREATE TYPE "SuppressionReason" AS ENUM ('UNSUBSCRIBED', 'BOUNCED', 'MANUAL_DNC');

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "doNotContact" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "suppressions" (
    "id" SERIAL NOT NULL,
    "orgId" INTEGER NOT NULL,
    "email" TEXT NOT NULL,
    "reason" "SuppressionReason" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" INTEGER,

    CONSTRAINT "suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "suppressions_orgId_idx" ON "suppressions"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "suppressions_orgId_email_key" ON "suppressions"("orgId", "email");

-- AddForeignKey
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
