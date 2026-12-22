-- ROLEVO portal de parceiros — Fase 2 — operações (estrutura).
-- Escrita no formato do `prisma migrate`; validar com `npm run db:check-drift`.

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('PENDING_ASSIGNMENT', 'READY_FOR_HANDOVER', 'HANDED_OVER', 'RETURNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReservationSource" AS ENUM ('WEBHOOK', 'MANUAL');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'PORTAL');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- AlterTable
ALTER TABLE "Kit" ADD COLUMN     "serialNumber" INTEGER;

-- AlterTable
ALTER TABLE "Partner" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "operatedByRolevo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Reservation" (
    "id" UUID NOT NULL,
    "shopId" UUID NOT NULL,
    "partnerId" UUID,
    "status" "ReservationStatus" NOT NULL,
    "source" "ReservationSource" NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "shopifyOrderGid" TEXT,
    "lineItemRef" TEXT,
    "kitModel" TEXT NOT NULL,
    "exceptionReason" TEXT,
    "expectedReturnAt" TIMESTAMPTZ(3),
    "handedOverAt" TIMESTAMPTZ(3),
    "returnedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationKit" (
    "id" UUID NOT NULL,
    "shopId" UUID NOT NULL,
    "reservationId" UUID NOT NULL,
    "kitId" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "activeKitId" UUID,
    "activeReservationId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ReservationKit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerOperation" (
    "id" UUID NOT NULL,
    "shopId" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "reservationId" UUID,
    "kitId" UUID NOT NULL,
    "actorRef" TEXT NOT NULL,
    "reason" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" BIGSERIAL NOT NULL,
    "shopId" UUID NOT NULL,
    "kitId" UUID NOT NULL,
    "fromStatus" "KitStatus",
    "toStatus" "KitStatus" NOT NULL,
    "fromPartnerId" UUID,
    "toPartnerId" UUID,
    "reservationId" UUID,
    "reason" TEXT NOT NULL,
    "actorType" "ActorType" NOT NULL,
    "actorRef" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "shopId" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "reservationId" UUID,
    "channel" "NotificationChannel" NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookReceipt" (
    "id" UUID NOT NULL,
    "shopDomain" TEXT NOT NULL,
    "webhookId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "status" "WebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),

    CONSTRAINT "WebhookReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Reservation_shopId_partnerId_status_idx" ON "Reservation"("shopId", "partnerId", "status");

-- CreateIndex
CREATE INDEX "Reservation_shopId_status_idx" ON "Reservation"("shopId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_shopId_idempotencyKey_key" ON "Reservation"("shopId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "ReservationKit_activeKitId_key" ON "ReservationKit"("activeKitId");

-- CreateIndex
CREATE UNIQUE INDEX "ReservationKit_activeReservationId_key" ON "ReservationKit"("activeReservationId");

-- CreateIndex
CREATE INDEX "ReservationKit_shopId_kitId_idx" ON "ReservationKit"("shopId", "kitId");

-- CreateIndex
CREATE INDEX "PartnerOperation_shopId_partnerId_occurredAt_idx" ON "PartnerOperation"("shopId", "partnerId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerOperation_shopId_idempotencyKey_key" ON "PartnerOperation"("shopId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "StockMovement_shopId_kitId_idx" ON "StockMovement"("shopId", "kitId");

-- CreateIndex
CREATE INDEX "StockMovement_shopId_toPartnerId_occurredAt_idx" ON "StockMovement"("shopId", "toPartnerId", "occurredAt");

-- CreateIndex
CREATE INDEX "StockMovement_shopId_fromPartnerId_occurredAt_idx" ON "StockMovement"("shopId", "fromPartnerId", "occurredAt");

-- CreateIndex
CREATE INDEX "Notification_channel_status_nextAttemptAt_idx" ON "Notification"("channel", "status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "Notification_shopId_partnerId_channel_createdAt_idx" ON "Notification"("shopId", "partnerId", "channel", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_shopId_dedupeKey_key" ON "Notification"("shopId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookReceipt_webhookId_key" ON "WebhookReceipt"("webhookId");

-- CreateIndex
CREATE INDEX "WebhookReceipt_status_receivedAt_idx" ON "WebhookReceipt"("status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Kit_shopId_serialNumber_key" ON "Kit"("shopId", "serialNumber");

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationKit" ADD CONSTRAINT "ReservationKit_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationKit" ADD CONSTRAINT "ReservationKit_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "Kit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
