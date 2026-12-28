// Usage: node tooling/motor-fields.mjs
// Solves the fields of the electric machine (source/model/motor-field.ts) and writes them to source/model/motor-fields.bin.
// Run it again after a change to the machine or its steel. It takes a few minutes.
import { writeFileSync } from 'node:fs';

import { runnerImport } from 'vite-plus';

const model = `${import.meta.dirname}/../source/model/`,
  {
    module: { createMachine, fieldGrid, machineFields, packFields },
  } = await runnerImport(`${model}motor-field.ts`, { configFile: false }),
  sheet = createMachine(4 / fieldGrid.cell);
writeFileSync(`${model}motor-fields.bin`, new Uint8Array(packFields(sheet, machineFields(sheet, 24))));
