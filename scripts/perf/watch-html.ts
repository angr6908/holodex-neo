// A direct visit to watch pages, as the server streams them: when the HTML first carries the
// player's frame (a youtube.com embed), when it first carries the details below it (the channel
// link), and when the response ends. For a cold visit, use videos the server hasn't seen since it
// started: each video is cold only once.
//
//   bun scripts/perf/watch-html.ts <base> [--phone] <videoId>…
//
// Measured with it: a live stream or a video in a kept list has its player at 13–42ms; a phone's
// cold visit at 9–15ms (the player goes out before the video's data); a desktop's cold visit
// waits for Holodex (254–703ms): the layout depends on whether the video has a chat column.
const args = process.argv.slice(2);
const phone = args.includes("--phone");
const [base, ...ids] = args.filter((a) => a !== "--phone");
const ua = phone
  ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
  : "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const f = (n: number) => (n < 0 ? "never" : `${Math.round(n)}ms`);
for (const id of ids) {
  const t0 = performance.now();
  const res = await fetch(`${base}/watch/${id}`, {
    headers: { "sec-fetch-dest": "document", accept: "text/html", "user-agent": ua },
  });
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let html = "";
  let playerAt = -1;
  let detailsAt = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    html += dec.decode(value, { stream: true });
    const now = performance.now() - t0;
    if (playerAt < 0 && html.includes(`youtube.com/embed/${id}`)) playerAt = now;
    if (detailsAt < 0 && /href="\/channel\/UC[\w-]{22}"/.test(html)) detailsAt = now;
  }
  const times = `player ${f(playerAt)}, details ${f(detailsAt)}, done ${f(performance.now() - t0)}`;
  console.log(`${phone ? "phone  " : "desktop"} ${id}: ${times}`);
}
export {};
