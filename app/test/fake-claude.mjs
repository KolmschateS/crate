#!/usr/bin/env node
// Stand-in for the `claude` CLI in gig description tests: logs {argv, cwd} to FAKE_CLAUDE_LOG and answers with
// constraints wrapped in chatter, like a model might.
import { appendFileSync } from "node:fs";

if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + "\n");
console.log('Here are the constraints:\n```json\n{"name": "Opening", "durationMin": 60, "bpm": {"start": 122, "end": 126}}\n```');
