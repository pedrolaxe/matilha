-- CreateTable
CREATE TABLE "CloudLink" (
    "tenantId" UUID NOT NULL,
    "slug" TEXT,
    "transferKeyEnc" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CloudLink_pkey" PRIMARY KEY ("tenantId")
);

-- AddForeignKey
ALTER TABLE "CloudLink" ADD CONSTRAINT "CloudLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Da plataforma: o papel das consultas de empresa não lê nem escreve aqui.
REVOKE ALL ON "CloudLink" FROM ac_tenant;
