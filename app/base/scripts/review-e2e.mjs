// Records the real browser suite, then creates a replay for customer reviews.
import { spawn, spawnSync } from 'node:child_process'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  renameSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative, basename } from 'node:path'

const base = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const rebuilding = args[0] === '--rebuild'
if (
  rebuilding &&
  !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(args[1] ?? '')
)
  throw new Error('Use --rebuild with a saved review timestamp.')
const run = rebuilding
  ? args[1]
  : new Date().toISOString().replace(/[:.]/g, '-')
const directory = join(base, 'playwright-report', 'reviews', run)
const html = join(directory, 'html')
const recordings = join(html, 'recordings')
mkdirSync(recordings, { recursive: true })

async function execute(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: base,
      stdio: 'inherit',
      ...options,
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)))
  })
}
console.log(
  `${rebuilding ? 'Rebuilding replay' : 'Live review'}: ${run}\nBrowser actions run at a slower pace. Recordings are saved under ${directory}.`,
)
let status = rebuilding
  ? 0
  : await execute(
      'pnpm',
      [
        'exec',
        'playwright',
        'test',
        '-c',
        'playwright.review.config.ts',
        ...args,
      ],
      {
        env: { ...process.env, BASE_REVIEW_RUN: run },
      },
    )
const results = JSON.parse(
  readFileSync(join(directory, 'results.json'), 'utf8'),
)
if (rebuilding)
  status = results.stats.unexpected || results.errors.length ? 1 : 0
// The HTML reporter creates its folder at the end of the suite.
mkdirSync(recordings, { recursive: true })
const chapters = []
function videoOrder(attachment) {
  if (attachment.name !== 'video') return 1000
  const match = basename(attachment.path).match(/^video(?:-(\d+))?\.webm$/)
  return Number(match?.[1] ?? 0)
}
function collect(suites) {
  for (const suite of suites) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        for (const result of test.results) {
          const videos = result.attachments
            .filter((attachment) =>
              attachment.contentType?.startsWith('video/'),
            )
            .sort((a, b) => videoOrder(a) - videoOrder(b))
          for (const [index, video] of videos.entries()) {
            const name = `${String(chapters.length + 1).padStart(2, '0')}.webm`
            copyFileSync(video.path, join(recordings, name))
            chapters.push({
              title: `${spec.title}${video.name !== 'video' ? ` — ${video.name}` : index ? ' — additional tab' : ''}`,
              status: result.status,
              video: `recordings/${name}`,
            })
          }
        }
      }
    }
    collect(suite.suites ?? [])
  }
}
collect(results.suites)

const available = (command) =>
  spawnSync(command, ['-version'], { stdio: 'ignore' }).status === 0
let combined = false
let elapsed = 0
if (chapters.length && available('ffmpeg') && available('ffprobe')) {
  const segments = []
  for (const [index, chapter] of chapters.entries()) {
    const segment = join(
      recordings,
      `${String(index + 1).padStart(2, '0')}.mp4`,
    )
    console.log(
      `Encoding review chapter ${index + 1}/${chapters.length}: ${chapter.title}`,
    )
    const encoded = await execute('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      join(html, chapter.video),
      '-an',
      '-vf',
      'fps=25,scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      segment,
    ])
    if (encoded) throw new Error(`Video encoding failed for ${chapter.title}`)
    const duration = spawnSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        segment,
      ],
      { encoding: 'utf8' },
    )
    if (duration.status)
      throw new Error(`Cannot read duration for ${chapter.title}`)
    chapter.start = elapsed
    chapter.duration = Number(duration.stdout.trim())
    elapsed += chapter.duration
    segments.push(segment)
  }
  const playlist = join(recordings, 'concat.txt')
  // The generated segment names contain no quotes or spaces.
  writeFileSync(
    playlist,
    segments.map((path) => `file '${relative(recordings, path)}'`).join('\n'),
  )
  const metadata = join(recordings, 'chapters.txt')
  const escape = (value) =>
    value.replace(/[=;#\\\n]/g, (character) => `\\${character}`)
  writeFileSync(
    metadata,
    ';FFMETADATA1\n' +
      chapters
        .map(
          (chapter) =>
            `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(chapter.start * 1000)}\nEND=${Math.round((chapter.start + chapter.duration) * 1000)}\ntitle=${escape(chapter.title)}\n`,
        )
        .join(''),
  )
  const joined = await execute('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    playlist,
    '-f',
    'ffmetadata',
    '-i',
    metadata,
    '-map_metadata',
    '1',
    '-map_chapters',
    '1',
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    join(html, 'full-flow.partial.mp4'),
  ])
  if (joined) throw new Error('Combining the review videos failed')
  renameSync(join(html, 'full-flow.partial.mp4'), join(html, 'full-flow.mp4'))
  combined = true
} else
  console.log(
    'Install ffmpeg and ffprobe for a combined MP4; individual browser recordings and traces are available.',
  )

writeFileSync(
  join(directory, 'chapters.json'),
  JSON.stringify(chapters, null, 2),
)
const payload = JSON.stringify({ chapters, combined, run, status }).replace(
  /</g,
  '\\u003c',
)
writeFileSync(
  join(html, 'review.html'),
  `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TanStack Base · Browser review</title>
<style>
*{box-sizing:border-box}body{margin:0;font:15px system-ui;background:#0f172a;color:#e2e8f0}header{padding:20px 28px;border-bottom:1px solid #334155;display:flex;gap:24px;align-items:center;flex-wrap:wrap}h1{font-size:22px;margin:0}a{color:#7dd3fc}main{display:grid;align-items:start;grid-template-columns:330px 1fr;gap:24px;padding:24px}nav{display:flex;flex-direction:column;gap:8px;max-height:calc(100vh - 140px);overflow:auto}button{background:#1e293b;border:1px solid #334155;border-radius:8px;color:inherit;text-align:left;padding:12px;cursor:pointer;font:inherit}button[aria-current=true]{border-color:#38bdf8;background:#164e63}button span{display:block;color:#86efac;font-size:12px;margin-top:6px}button[data-status=failed] span{color:#fca5a5}video{width:100%;border-radius:10px;background:#000}h2{font-size:18px}p{color:#94a3b8;line-height:1.5}@media(max-width:900px){main{grid-template-columns:1fr}nav{max-height:260px;overflow:auto}}
</style><header><h1>TanStack Base · Browser review</h1><a href="index.html">Test results, individual recordings & traces</a><a id="download" download>Download full recording</a><label>Speed <select aria-label="Playback speed"><option value="1">1×</option><option value="1.5">1.5×</option><option value="2">2×</option><option value="3">3×</option></select></label></header>
<main><nav aria-label="Review chapters"></nav><section><video controls preload="metadata"></video><h2 id="caption"></h2><p id="summary"></p><p>Use the chapters to jump to a workflow. The recorded suite uses disposable accounts and data.</p></section></main>
<script>
const data=${payload};const player=document.querySelector('video');const nav=document.querySelector('nav');const caption=document.querySelector('#caption');
document.querySelector('#summary').textContent=(data.status?'Some tests failed':'All tests passed')+' · '+data.run;
document.querySelector('select').onchange=event=>{player.playbackRate=Number(event.target.value)};
const download=document.querySelector('#download');if(data.combined){player.src='full-flow.mp4';download.href='full-flow.mp4'}else download.remove();
const buttons=data.chapters.map((chapter,index)=>{const button=document.createElement('button');button.dataset.status=chapter.status;button.textContent=(index+1)+'. '+chapter.title;const label=document.createElement('span');label.textContent=chapter.status;button.append(label);button.onclick=()=>{if(data.combined){player.currentTime=chapter.start}else{player.src=chapter.video;caption.textContent=chapter.title;buttons.forEach((b,i)=>b.setAttribute('aria-current',String(i===index)))}player.play().catch(()=>{})};nav.append(button);return button});
if(data.chapters.length){caption.textContent=data.chapters[0].title;buttons[0].setAttribute('aria-current','true');if(!data.combined)player.src=data.chapters[0].video}
player.addEventListener('timeupdate',()=>{if(!data.combined)return;let index=0;data.chapters.forEach((chapter,i)=>{if(player.currentTime>=chapter.start)index=i});caption.textContent=data.chapters[index].title;buttons.forEach((button,i)=>button.setAttribute('aria-current',String(i===index)))})
</script></html>`,
)
writeFileSync(
  join(base, 'playwright-report', 'latest-review.txt'),
  `${join(html, 'review.html')}\n`,
)
console.log(
  `\nReview replay: ${join(html, 'review.html')}\n${combined ? `Full recording: ${join(html, 'full-flow.mp4')}\n` : ''}Interactive report: pnpm exec playwright show-report ${relative(base, html)} --host 127.0.0.1 --port 9323\nOpen http://127.0.0.1:9323/review.html after starting the report server.`,
)
process.exitCode = status
