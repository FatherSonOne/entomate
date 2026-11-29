import { readFileSync, writeFileSync } from 'node:fs'
import { guideVersion, guideSections, SHORTCUTS } from '../src/components/UsersGuide/guideData.js'

// Render builds the backend from its own Docker context, so ship the source beside the read tool.
const output = new URL('../../backend/content/user-guide.json', import.meta.url)
const contents = JSON.stringify({ version: guideVersion, sections: guideSections, shortcuts: SHORTCUTS }, null, 2) + '\n'

if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replace(/\r\n/g, '\n') !== contents) {
    console.error('The Ask Entomate guide is out of date. Run node frontend/scripts/sync-user-guide-source.mjs from the repo root.')
    process.exitCode = 1
  }
} else {
  writeFileSync(output, contents)
}
