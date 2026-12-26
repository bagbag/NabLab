/**
 * Creature cells from Bert Chan's Lenia catalogue (github.com/Chakazul/Lenia, Python/animals.json), Copyright (c) 2018
 * Bert Chan, MIT License; the full notice ships in public/RUNTIME-LICENSES.txt.
 */

/** Orbium unicaudatus (O2u) for R 13, T 10, mu 0.15, sigma 0.015, in the catalogue's run-length code. */
const orbiumCode =
  '7.MD6.qL$6.pKqEqFURpApBRAqQ$5.VqTrSsBrOpXpWpTpWpUpCrQ$4.CQrQsTsWsApITNPpGqGvL$3.IpIpWrOsGsBqXpJ4.LsFrL$' +
  'A.DpKpSpJpDqOqUqSqE5.ExD$qL.pBpTT2.qCrGrVrWqM5.sTpP$.pGpWpD3.qUsMtItQtJ6.tL$.uFqGH3.pXtOuR2vFsK5.sM$' +
  '.tUqL4.GuNwAwVxBwNpC4.qXpA$2.uH5.vBxGyEyMyHtW4.qIpL$2.wV5.tIyG3yOxQqW2.FqHpJ$2.tUS4.rM2yOyJyOyHtVpPMpFqNV$' +
  '2.HsR4.pUxAyOxLxDxEuVrMqBqGqKJ$3.sLpE3.pEuNxHwRwGvUuLsHrCqTpR$3.TrMS2.pFsLvDvPvEuPtNsGrGqIP$' +
  '4.pRqRpNpFpTrNtGtVtStGsMrNqNpF$5.pMqKqLqRrIsCsLsIrTrFqJpHE$6.RpSqJqPqVqWqRqKpRXE$8.OpBpIpJpFTK!';

/** The Orbium's cells a side, its kernel radius in those cells, and its heading unrotated (radians, y down). */
export const orbiumCells = 20;
export const orbiumRadius = 13;
export const orbiumHeading = 1.2;

/** The Orbium's occupancy, 0 to 1, row by row. */
export const orbium: readonly number[] = orbiumCode
  .slice(0, -1)
  .split('$')
  .flatMap((line) => {
    // A run count, then `.` for empty, A..X for 1 to 24, or p..y and A..X for the rest up to 255.
    const row = [...line.matchAll(/(\d*)([p-y]?)([.A-X])/g)].flatMap(([, count, high, low]) =>
      Array<number>(Number(count || 1)).fill(
        low === '.' ? 0 : ((high ? high.charCodeAt(0) - 111 : 0) * 24 + low.charCodeAt(0) - 64) / 255,
      ),
    );
    return [...row, ...Array<number>(orbiumCells - row.length).fill(0)];
  });
