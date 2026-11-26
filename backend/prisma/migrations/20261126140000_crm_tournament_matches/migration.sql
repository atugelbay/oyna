ALTER TABLE "tournaments" ADD COLUMN "stage" TEXT NOT NULL DEFAULT 'group',
    ADD COLUMN "roomIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "tournament_teams" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "disqualified" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "TournamentMatchStatus" AS ENUM ('PREPARING', 'PREPARED', 'PLAYING', 'COUNTED', 'ABORTED', 'CANCELLED');

CREATE TABLE "tournament_matches" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "setId" TEXT NOT NULL,
    "status" "TournamentMatchStatus" NOT NULL DEFAULT 'PREPARING',
    "engineSessionId" TEXT,
    "score" INTEGER,
    "reason" TEXT,
    "roster" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "tournament_matches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tournament_matches_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tournament_matches_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "tournament_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tournament_matches_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "tournament_matches_engineSessionId_key" ON "tournament_matches"("engineSessionId");
CREATE INDEX "tournament_matches_tournamentId_createdAt_idx" ON "tournament_matches"("tournamentId", "createdAt");
CREATE INDEX "tournament_matches_teamId_attempt_roomId_idx" ON "tournament_matches"("teamId", "attempt", "roomId");
CREATE UNIQUE INDEX "tournament_matches_one_live_per_room" ON "tournament_matches"("roomId") WHERE "status" IN ('PREPARING', 'PREPARED', 'PLAYING');
CREATE UNIQUE INDEX "tournament_matches_one_live_per_team" ON "tournament_matches"("teamId") WHERE "status" IN ('PREPARING', 'PREPARED', 'PLAYING');
CREATE UNIQUE INDEX "tournament_matches_count_once" ON "tournament_matches"("teamId", "attempt", "roomId") WHERE "status" = 'COUNTED';
