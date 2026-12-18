// Desktop worker. Only a public provider ID and a quality preset cross stdin.
import { readFileSync } from "node:fs";
try {
  const job = JSON.parse(readFileSync(0, "utf8"));
  let skipped = false;
  const filename = await download(job.id, (status, detail) => {
    if (status === "Skipped") skipped = true;
    console.log(JSON.stringify({status,detail}));
  }, {profile: job.profile});
  console.log(JSON.stringify({filename,skipped}));
} catch (e) {
  const detail = String(e.message).replace(/https?:\/\/\S+/g, "[link]").slice(0,400);
  console.log(JSON.stringify({error:detail}));
  process.exitCode=1;
}
