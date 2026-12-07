#!/usr/bin/env node
// Stand-in for ffmpeg in tests: copies the -i input to the last argument after a short delay.
// FAKE_FFMPEG_LOG, if set, gets one line of argv per call; an input whose name contains "fail" exits 1.
import { appendFileSync, copyFileSync } from "node:fs";

const argv = process.argv.slice(2);
if (process.env.FAKE_FFMPEG_LOG) appendFileSync(process.env.FAKE_FFMPEG_LOG, JSON.stringify(argv) + "\n");
const input = argv[argv.indexOf("-i") + 1];
await new Promise((r) => setTimeout(r, 50));
if (input.includes("fail")) {
  process.stderr.write("Invalid data found when processing input\n");
  process.exit(1);
}
copyFileSync(input, argv[argv.length - 1]);
