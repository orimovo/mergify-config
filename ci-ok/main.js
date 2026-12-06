'use strict';
const { verdict } = require('./verdict');

let needs;
try {
  needs = JSON.parse(process.env.INPUT_NEEDS || '');
} catch {
  needs = undefined;
}

const result = verdict(needs);
for (const job of result.blocking) {
  console.log(`::error::${job.name}: ${job.result}`);
}
if (result.reason === 'invalid-needs') {
  console.log('::error::The needs input is not a JSON object. Pass ${{ toJSON(needs) }}.');
}
process.exitCode = result.ok ? 0 : 1;
