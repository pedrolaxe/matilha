-- CreateEnum
CREATE TYPE "MemoryKind" AS ENUM ('FACT', 'EVENT');

-- AlterTable
ALTER TABLE "AgentMemory" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "kind" "MemoryKind" NOT NULL DEFAULT 'FACT',
ADD COLUMN     "refs" JSONB;
