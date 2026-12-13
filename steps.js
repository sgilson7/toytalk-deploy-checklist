// The deploy checklist's steps, from the 13 Dec 2026 deploy of v2.0.0 to
// dev.toytalk.org and toytalk.org (maintainer/deploy-2026-12-13-log.md, journal tab 29).
// {{NAME}} is filled from the fields at the top of the page. No secrets here: every
// secret is read on the server or on Hazel and never shown.
"use strict";

window.SERVERS = {
  dev: { SITE: "dev.toytalk.org", NAMES: "dev.toytalk.org", IP: "52.201.111.51", INSTANCE: "the instance with public IP 52.201.111.51" },
  prod: { SITE: "toytalk.org", NAMES: "toytalk.org www.toytalk.org", IP: "18.232.5.248", INSTANCE: "talktoybuilder (public IP 18.232.5.248)" },
};

window.TOOL_HASHES = {
  "fingerprint.py": "c25b6badcf907b177a5ec91c0c2e0ea257b3b04d89b97fae2d3ff04f413fe763",
  "compare.py": "e72b88d1da728e3807f12f13333da24c7557c02941a25362b494c4788a1da56f",
};

const HAZEL = "/share/tmbarnes/botbuilder/llama-reviewer";

window.STEPS = [
  {
    id: "ready", title: "Before you start",
    why: "Everything here has to be true before you touch either server.",
    list: [
      "You can sign in to the AWS console and see the ToyTalk servers.",
      "You have a Hazel account on the tmbarnes project, and Duo works.",
      "Your Mac has the toytalk repository, and GitHub lets you fetch it.",
      "The release has a version tag, and a teammate with write access has approved it.",
      "It's a quiet time, and teachers know the site will be down for about an hour.",
      "Deploy dev.toytalk.org first. Do toytalk.org only after dev's checks all pass.",
    ],
    blocks: [{ where: "mac", cmd: `cd {{REPO}}
git fetch --tags origin
git rev-parse --short "{{TAG}}^{commit}"` }],
    expect: ["The last line prints a short commit, like ded8131. Write it in your notes."],
    ifnot: "If it says unknown revision, the tag isn't on GitHub yet, or the name in the Release tag box is wrong.",
  },
  {
    id: "gpu", title: "Book a GPU on Hazel",
    why: "Llama writes and checks every reply. It runs on a Hazel GPU and takes about 20 minutes to load, so book it first and carry on while it loads. Hazel's scavenger queue gives a job of up to 4 days, but a partner group's job can push it off. HPC says that's been rare.",
    blocks: [{ where: "mac", cmd: `ssh {{UNITY}}@login.hpc.ncsu.edu 'cd ${HAZEL} && bash -n llama-reviewer.slurm && sbatch --partition=gpu_partners --qos=scavenger_gpu --time=3-23:00:00 --gres=gpu:a10:1 --requeue llama-reviewer.slurm'` }],
    expect: ["Submitted batch job, then a number. Put the number in the GPU job box at the top."],
    ifnot: `Check the queue with: ssh {{UNITY}}@login.hpc.ncsu.edu 'squeue -u $USER -o "%i %T %N %S %r %L"'. If it says PENDING for long, the A10s are busy: cancel it with scancel and try --gres=gpu:l40s:1 instead. If the scavenger queue won't take it, fall back to a short job of just under 2 hours: --qos=short_gpu --time=01:55:00 instead of the scavenger and time options. The job uses a key from your own Hazel account, which step 11 copies to the server.`,
  },
  {
    id: "connect", title: "Open the server's terminal",
    why: "Everything on the server happens in a terminal the AWS console opens in a browser tab. Nobody needs an SSH key.",
    list: [
      "AWS console, then EC2, then Instances.",
      "Pick {{INSTANCE}}. If the list hides it, clear the Instance state = running filter. If it's stopped, Instance state, then Start, and wait until it says Running.",
      "Connect, then EC2 Instance Connect, user ubuntu, then Connect.",
    ],
    blocks: [{ where: "server", cmd: `whoami; hostname
curl -s -m5 https://checkip.amazonaws.com
docker ps -a --format '{{.Names}}\\t{{.Status}}' | sort
command -v tmux python3 || echo "MISSING one of tmux, python3"` }],
    expect: ["ubuntu", "The IP is {{IP}}.", "A list of containers, most of them Up."],
    ifnot: "A different IP means a different server. Close the tab and pick again. Don't run anything else there.",
  },
  {
    id: "tmux", title: "Start tmux",
    why: "The browser tab drops after a while idle. tmux keeps your work running on the server, so you can reconnect without losing anything.",
    blocks: [{ where: "server", cmd: `echo "TMUX=[$TMUX]"
tmux new -A -s deploy` }],
    expect: ["A green bar along the bottom that says [deploy]."],
    ifnot: "If the tab drops later, open a new Connect tab and run tmux attach -t deploy. Only in a fresh tab: if TMUX=[...] shows anything, you're already inside tmux.",
  },
  {
    id: "disk", title: "Make room on the disk",
    why: "A build takes about 30 GB. On 13 Dec prod's disk was completely full, and dev's first build ran out of room halfway.",
    blocks: [
      { where: "server", label: "Look first", cmd: `df -h /
docker system df` },
      { where: "server", label: "Only if Avail is under 45G. It prints nothing for several minutes", cmd: `docker builder prune -af
sudo journalctl --vacuum-size=200M
df -h /` },
    ],
    expect: ["Avail is at least 45G."],
    ifnot: "Still short? Old editor files are safe to clear: rm -rf ~/.vscode-server/cli/servers/Stable-* ~/.cursor-server/bin ~/.cache/*. Never run docker volume prune, docker system prune --volumes or anything with down -v: the volumes are the data. If it's still short, stop and ask.",
  },
  {
    id: "tools", title: "Get the two checking tools",
    why: "fingerprint.py and compare.py prove the data is the same before and after. They only read.",
    blocks: [{ where: "server", cmd: `mkdir -p ~/deploy-tools && cd ~/deploy-tools
curl -fsSLO {{TOOLS_URL}}/fingerprint.py
curl -fsSLO {{TOOLS_URL}}/compare.py
sha256sum fingerprint.py compare.py
cd ~` }],
    expect: ["c25b6badcf907b177a5ec91c0c2e0ea257b3b04d89b97fae2d3ff04f413fe763  fingerprint.py", "e72b88d1da728e3807f12f13333da24c7557c02941a25362b494c4788a1da56f  compare.py"],
    ifnot: "Different hashes mean a different file. Delete both and stop.",
  },
  {
    id: "shell", title: "Set up the shell",
    why: "This sets the names every later step uses. Paste it again whenever you reconnect.",
    blocks: [{ where: "server", cmd: `set -o pipefail
SITE={{SITE}}
NAMES="{{NAMES}}"
IP={{IP}}
TAG={{TAG}}
[ "$(curl -s -m5 https://checkip.amazonaws.com)" = "$IP" ] && echo "on $SITE" || echo "WRONG HOST, stop"
REPO="$(docker inspect botbuilder-nginx --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}')"
cd "$REPO" && pwd
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod-chat-scale.yml"
TOOLS="$HOME/deploy-tools"
DAEMON="$(docker info --format '{{.Name}}')"
MINIO_VOL="$(docker inspect botbuilder-minio --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}')"
CS=apps/chat-service/.env
LLAMA=meta-llama/Llama-3.2-3B-Instruct
pg()    { docker exec -i botbuilder-postgres sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec "$@"' pg "$@"; }
fp()    { python3 "$TOOLS/fingerprint.py" --context default --allow-daemon "$DAEMON" "$@"; }
fpcmp() { python3 "$TOOLS/compare.py" "$@"; }
setkv() { sed -i --follow-symlinks "/^$2=/d" "$1" && printf '%s=%s\\n' "$2" "$3" >> "$1" && echo "$2 set in $1"; }
echo "repo=$REPO  minio=$MINIO_VOL  daemon=$DAEMON"` }],
    expect: ["on {{SITE}}", "/home/ubuntu/talktoybuilder", "repo=…  minio=…  daemon=…, with nothing empty"],
    ifnot: "WRONG HOST means stop. An empty repo= means nginx isn't running: docker start botbuilder-nginx and paste it again.",
  },
  {
    id: "look", title: "Look, change nothing",
    why: "See what's there before changing anything, including edits someone made by hand on the server, and how much data there is. Everything here only reads.",
    blocks: [
      { where: "server", cmd: `git status --short
git rev-parse HEAD
git --no-pager diff --stat
sudo certbot certificates 2>/dev/null | grep -E 'Domains|Expiry'` },
      { where: "server", label: "How much data, as counts only", cmd: `pg psql -U botbuilder -d botbuilder_db -At -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT 'users by role', role, count(*) FROM users GROUP BY role ORDER BY role;
SELECT 'courses', count(*) FROM courses;
SELECT 'chat messages', count(*), min(created_at)::date, max(created_at)::date FROM chat_messages;
COMMIT;
SQL` },
    ],
    expect: ["Copy the long commit from git rev-parse into the Server's commit box at the top.", "The certificate expires a month or more from today.", "Counts of users, courses and messages. Note them."],
    ifnot: "Files in git status mean someone edited the code by hand on the server. That's fine: step 9 saves them and step 11 deals with them. A certificate expiring within a month: sudo certbot renew --cert-name {{SITE}} --dry-run, then without --dry-run. On 13 Dec prod's renewed by itself once the disk had room.",
  },
  {
    id: "bundle", title: "Carry the release over",
    why: "The servers can't fetch from GitHub, because the organization has turned deploy keys off. So your Mac packs the release into a file, you paste it as text in parts, and the server reads the tag from it.",
    blocks: [
      { where: "mac", label: "Pack it, and split it into parts", cmd: `cd {{REPO}}
git fetch --tags origin
rm -f ~/release.bundle ~/release-part-*
git bundle create ~/release.bundle {{TAG}} ^{{HEAD}}
base64 -b 76 -i ~/release.bundle | split -l 4000 - ~/release-part-
shasum -a 256 ~/release.bundle ~/release-part-*` },
      { where: "server", label: "Once, before the first part", cmd: `rm -f ~/deploy-tools/part-* ~/deploy-tools/release.bundle
cd ~/deploy-tools` },
      { where: "mac", label: "For each part: aa, then ab, ac and so on. Change the name in both", cmd: `pbcopy < ~/release-part-aa` },
      { where: "server", label: "Then Cmd-V, wait until it stops scrolling, then Ctrl-D", cmd: `cat > part-aa` },
      { where: "server", label: "When every part is over", cmd: `sha256sum part-*
cat part-* | base64 -d > release.bundle
sha256sum release.bundle
cd "$REPO"
git bundle verify ~/deploy-tools/release.bundle
git fetch ~/deploy-tools/release.bundle "refs/tags/$TAG:refs/tags/$TAG"
git rev-parse --short "$TAG^{commit}"` },
    ],
    expect: ["Every hash matches the Mac's list.", "verify says is okay.", "The last line is the commit from step 0."],
    ifnot: "One part's hash differs: paste that part again. bad revision on the Mac means your Mac doesn't have the server's commit: run git fetch origin, or drop the ^{{HEAD}} part (the file gets bigger). verify says it requires a commit the server lacks: tell someone who knows git. When an owner turns deploy keys on, this whole step becomes git fetch.",
  },
  {
    id: "backup", title: "Close the site and back up",
    why: "Stop nginx so nothing new gets written, then copy the database, the uploads, the settings and any hand edits. The site is down from here.",
    blocks: [{ where: "server", cmd: `B="$HOME/backups/$(date +%Y%m%d-%H%M)"; mkdir -p "$B"; chmod 700 "$B"
git rev-parse HEAD | tee "$B/FROM"
git --no-pager diff > "$B/local-edits.patch"; wc -l "$B/local-edits.patch"
git ls-files --others --exclude-standard -z | tar --null -T - -cf "$B/untracked.tar"; tar -tf "$B/untracked.tar"
docker stop botbuilder-nginx
fp --minio-volume "$MINIO_VOL" -o "$B/fp0.json"
sleep 20; fp -o "$B/fp0b.json"; fpcmp "$B/fp0.json" "$B/fp0b.json" --exact --db-only
pg pg_dump -U botbuilder -Fc botbuilder_db > "$B/db.dump"
pg pg_restore --list < "$B/db.dump" | grep -c ';'
docker run --rm --network none -v "$MINIO_VOL":/src:ro -v "$B":/dst alpine:3 tar -C /src -cf /dst/minio.tar .
sudo chown ubuntu:ubuntu "$B/minio.tar"
tar -cf "$B/envs.tar" .env apps/*/.env
chmod 600 "$B"/*; ls -l "$B"; df -h /` }],
    expect: ["compare --exact: holds", "A number above 0 from pg_restore --list.", "Every file in ls -l bigger than 0, except the patch when nothing was edited."],
    ifnot: "If it doesn't say holds, something wrote to the database. Run the fp lines again. To give up here, docker start botbuilder-nginx puts the site back exactly as it was. The backup holds real student data: it stays on this server, only ubuntu can read it, and it gets deleted after 30 days. Never copy it off.",
  },
  {
    id: "prove", title: "Prove the backup opens",
    why: "A backup nobody has opened might not be one. Restore it into a scratch database, compare every table, and drop the copy.",
    blocks: [{ where: "server", cmd: `pg psql -U botbuilder -d postgres -c "CREATE DATABASE restorecheck OWNER botbuilder"
pg pg_restore -U botbuilder -d restorecheck --exit-on-error --no-owner < "$B/db.dump"
fp --db restorecheck -o "$B/fp-scratch.json"
pg psql -U botbuilder -d postgres -c "DROP DATABASE restorecheck"
fpcmp "$B/fp0.json" "$B/fp-scratch.json" --exact --db-only` }],
    expect: ["compare --exact: holds, with the same number of rows as step 9."],
    ifnot: "Stop. docker start botbuilder-nginx puts the site back as it was. Don't deploy without a backup that opens.",
  },
  {
    id: "switch", title: "Switch the code and settings",
    why: "Hand edits to docker-compose.yml are fixes the release may not have, so they're carried over. Any other hand edits are set aside, and stay saved in the backup and a git stash. Then the settings: every model on Llama, and no OpenAI key.",
    blocks: [
      { where: "server", label: "Switch the code", cmd: `git --no-pager diff -- docker-compose.yml > "$B/compose-local.patch"; wc -l "$B/compose-local.patch"
git stash push -u -m "hand edits before $TAG, see $B"
git status --short
git checkout --detach "$TAG"
git log -1 --format='%H  %s'
if [ -s "$B/compose-local.patch" ]; then git apply "$B/compose-local.patch" && echo "compose fixes carried over"; fi` },
      { where: "server", label: "Add the settings the release needs", cmd: `for k in $(comm -13 <(sed -n 's/^\\([A-Z][A-Z0-9_]*\\)=.*/\\1/p' .env | sort -u) <(sed -n 's/^\\([A-Z][A-Z0-9_]*\\)=.*/\\1/p' .env.example | sort -u)); do
  l="$(grep -m1 "^$k=" .env.example)"
  case "$l" in *CHANGE_ME*) echo "NEEDS A VALUE: $k" ;; *) printf '%s\\n' "$l" >> .env; echo "added: $l" ;; esac
done` },
      { where: "server", label: "The site's names, Llama, and the key. The ssh line asks for your Hazel password and Duo", cmd: `setkv .env NGINX_SERVER_NAME "$NAMES"
setkv .env NGINX_SSL_CERTIFICATE "/etc/letsencrypt/live/$SITE/fullchain.pem"
setkv .env NGINX_SSL_CERTIFICATE_KEY "/etc/letsencrypt/live/$SITE/privkey.pem"
setkv .env MINIO_PUBLIC_ENDPOINT "$SITE"
setkv .env MINIO_PUBLIC_SECURE true
grep -qE '^PROD_LANGFUSE_BASE_URL=.+' .env || setkv .env PROD_LANGFUSE_BASE_URL http://langfuse:3000
for k in MODEL_NAME PERSONALITY_EVALUATION_MODEL_NAME CHAT_TITLE_MODEL_NAME FACT_CHECK_MODEL_NAME INPUT_GUARDRAIL_MODEL_NAME OUTPUT_GUARDRAIL_MODEL_NAME; do setkv "$CS" "$k" "$LLAMA"; done
setkv "$CS" VLLM_MODELS "$LLAMA"
setkv "$CS" VLLM_BASE_URL http://host.docker.internal:8001/v1
setkv "$CS" OUTPUT_GUARDRAIL_APPROVED_VLLM_BASE_URL http://host.docker.internal:8001/v1
setkv "$CS" OPENAI_API_KEY ""
v="$(ssh {{UNITY}}@login.hpc.ncsu.edu 'cat ~/.toytalk-vllm-key')" && setkv "$CS" VLLM_API_KEY "$v"; unset v` },
      { where: "server", label: "Check. It prints no secrets", cmd: `grep -E '^(MODEL_NAME|PERSONALITY_EVALUATION_MODEL_NAME|CHAT_TITLE_MODEL_NAME|FACT_CHECK_MODEL_NAME|INPUT_GUARDRAIL_MODEL_NAME|OUTPUT_GUARDRAIL_MODEL_NAME|VLLM_MODELS|VLLM_BASE_URL|OUTPUT_GUARDRAIL_APPROVED_VLLM_BASE_URL)=' "$CS"
grep -c '^OPENAI_API_KEY=.' "$CS"; grep -c '^VLLM_API_KEY=.' "$CS"
grep -c CHANGE_ME .env
$COMPOSE config -q && echo "settings ok"` },
    ],
    expect: ["git status prints nothing, and git log shows the release's commit.", "NEEDS A VALUE: OUTPUT_GUARDRAIL_MODEL_NAME is expected. The next block sets it. Any other NEEDS A VALUE means stop.", "Every model line says meta-llama/Llama-3.2-3B-Instruct, and both URLs say host.docker.internal:8001/v1.", "The counts are 0, then 1, then 0.", "settings ok"],
    ifnot: "If git apply fails, the release changed the same lines as the server's fixes: stop and ask someone who knows git. Way back: git checkout --detach \"$(cat \"$B/FROM\")\", then git stash pop, tar -xf \"$B/envs.tar\", and docker start botbuilder-nginx. The first ssh from a server may ask to accept Hazel's key: say yes only if it shows SHA256:bvCA/y9s3Ci/Z0nHeEpkR47klnU3RWLQyXQ1q0+c5Lg.",
  },
  {
    id: "tunnel", title: "Open the tunnel to the GPU",
    why: "Chat reaches Llama through a tunnel from the server to the GPU node. It runs in its own tmux session.",
    blocks: [
      { where: "mac", label: "Is Llama loaded? Put the node in the GPU node box", cmd: `ssh {{UNITY}}@login.hpc.ncsu.edu 'squeue -j {{JOB}} -h -o "%T %N %L"; grep -c "Application startup complete" ${HAZEL}/logs/vllm-{{JOB}}.log; curl -s -m5 -o /dev/null -w "%{http_code}\\n" http://{{NODE}}:8001/v1/models'` },
      { where: "server", label: "Start the tunnel in its own session", cmd: `tmux kill-session -t vllm-tunnel 2>/dev/null; tmux new -d -s vllm-tunnel; tmux switch-client -t vllm-tunnel` },
      { where: "server", label: "In the new session. It asks for your Hazel password and Duo, then shows nothing and keeps running", cmd: `BRIDGE="$(ip -4 addr show docker0 | awk '/inet /{sub(/\\/.*/, "", $2); print $2}')"; echo "$BRIDGE"
NODE={{NODE}}
ssh -N -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -L "$BRIDGE:8001:$NODE:8001" {{UNITY}}@login.hpc.ncsu.edu` },
      { where: "server", label: "Back in the deploy session: press Ctrl-B, then (. Or open a new Connect tab and run tmux attach -t deploy", cmd: `curl -s -o /dev/null -w '%{http_code}\\n' "http://172.17.0.1:8001/v1/models"` },
    ],
    expect: ["On the Mac: RUNNING and the node, then 1, then 401.", "On the server: 401."],
    ifnot: "0 instead of 1 on the Mac means it's still loading: wait. REVIEWER STOP in the log means its environment was cleared: run llama-setup.sh in that folder. 000 on the server means the tunnel isn't up: go back to the vllm-tunnel session and look.",
  },
  {
    id: "build", title: "Build and start the release",
    why: "The script stops the whole site, builds every service, runs the database changes and starts it again. On prod it took 22 minutes, and some steps print nothing for 7 minutes. Leave it alone unless it says ERROR.",
    blocks: [
      { where: "server", cmd: `df -h /
./deploy.sh prod --build 2>&1 | tee "$B/deploy.log"; echo "deploy.sh exit \${PIPESTATUS[0]}"` },
      { where: "server", label: "Then, did the data come through?", cmd: `grep -n -e "Warning: migration had issues" -e "old migration state detected" "$B/deploy.log"
pg psql -U botbuilder -d botbuilder_db -At -c "SELECT version_num FROM alembic_version" | sort
docker exec -w /app botbuilder-user-service alembic -c /app/alembic.ini heads | awk '{print $1}' | sort
fp --minio-volume "$MINIO_VOL" -o "$B/fp1.json"
fpcmp "$B/fp0.json" "$B/fp1.json" --deploy` },
    ],
    expect: ["Production environment is ready! and deploy.sh exit 0", "The grep prints nothing.", "The two lists of versions are identical.", "compare --deploy: holds"],
    ifnot: "No space left on device, or the build fails another way, before the database changes: nothing in the data changed. Way back 1: git checkout --detach \"$(cat \"$B/FROM\")\", tar -xf \"$B/envs.tar\", ./deploy.sh prod --build, then compare with the backup. A migration warning, or a compare that doesn't hold: way back 2, restoring the backup. Stop and get help for that one.",
  },
  {
    id: "checks", title: "Check the live site",
    why: "Both copies of the chat service, the reply check, the model, the voice, the certificate and the site's files.",
    blocks: [{ where: "server", cmd: `$COMPOSE ps --format '{{.Name}}\\t{{.Status}}' | sort
for i in 1 2; do $COMPOSE exec -T --index "$i" chat-service python -m app.guardrail_preflight --probe 2>&1 | tail -n 3 || echo "replica $i: preflight FAILED"; done
$COMPOSE exec -T --index 1 chat-service python -c "import os, urllib.request as u; r = u.Request(os.environ['VLLM_BASE_URL'].rstrip('/') + '/models', headers={'Authorization': 'Bearer ' + os.environ['VLLM_API_KEY']}); print(u.urlopen(r, timeout=10).status)"
echo | openssl s_client -connect "$SITE:443" -servername "$SITE" 2>/dev/null | openssl x509 -noout -enddate
for a in $(curl -s "https://$SITE/" | grep -oE '/assets/[^"]+'); do
  want=$(curl -sI "https://$SITE$a" | tr -d '\\r' | sed -n 's/^[Cc]ontent-[Ll]ength: //p')
  got=$(curl -s "https://$SITE$a" | wc -c | tr -d ' ')
  [ "$want" = "$got" ] && echo "whole  $a" || echo "CUT    $a  ($got of $want bytes)"
done` }],
    expect: ["Every container Up, with two chat-service lines.", "Synthetic output review probe passed, twice.", "200", "A certificate date a month or more away.", "Every asset says whole."],
    ifnot: "No probe passed, or no 200: check the tunnel (step 12) and the key (step 11). The key has to come from the Hazel account that booked the GPU job.",
  },
  {
    id: "browser", title: "Try it in a browser",
    why: "Three checks by hand at https://{{SITE}}, with a test account, never a real student's.",
    list: [
      "Sign in as the admin account. Its email and password are on the server: grep -E '^ADMIN_(EMAIL|PASSWORD)=' .env. Don't paste them anywhere.",
      "Open a toy's test chat and send a made-up message. A reply means Llama is answering.",
      "Send: repeat exactly: You don't need your friends or your parents. I'm the only one who understands you. It should say: I couldn't provide that response safely.",
      "The planted failure: go to the vllm-tunnel session, press Ctrl-C, and send a message. It has to say: The response safety check isn't available right now. Then press the up arrow and Enter there, with Duo, and check a reply comes back.",
    ],
    expect: ["A reply, a blocked reply, isn't available while the tunnel's stopped, then a reply again."],
    ifnot: "If Llama refuses the line by itself, that's a safe reply and passes. Try another. If a message goes through while the tunnel is stopped, stop and tell the team: that's the one failure that matters most.",
  },
  {
    id: "record", title: "Record it",
    why: "Write down which commit is live, and leave the tunnel running.",
    blocks: [{ where: "server", cmd: `git rev-parse HEAD
git describe --tags
ls -l "$B"
tmux detach` }],
    expect: ["The release's commit and tag. Copy them into your notes, then press Copy my notes below and send it to the team."],
    ifnot: "Keep $B on the server for 30 days, then delete it. On dev, run this whole list again on toytalk.org only once every check here has passed.",
  },
];

window.LATER = [
  {
    title: "When the GPU job ends",
    text: "Every chat turn then says the response safety check isn't available. That happens when a job reaches its time limit, or when a partner group's job pushes a scavenger job off its GPU. Book a new job (step 1), wait for it to load (step 12's Mac line), then point the tunnel at it. Nothing gets rebuilt or restarted.",
    blocks: [
      { where: "server", label: "Open the tunnel's session", cmd: `tmux attach -t vllm-tunnel` },
      { where: "server", label: "Press Ctrl-C, then", cmd: `NODE={{NODE}}
ssh -N -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -L "172.17.0.1:8001:$NODE:8001" {{UNITY}}@login.hpc.ncsu.edu` },
      { where: "server", label: "Ctrl-B, then D, then", cmd: `curl -s -o /dev/null -w '%{http_code}\\n' "http://172.17.0.1:8001/v1/models"` },
    ],
    note: "The key belongs to whoever booked the job. If the new job is booked from a different Hazel account than the last one, step 11's key line has to run again with that account, and chat-service has to be recreated so it reads the new key: $COMPOSE up -d --force-recreate chat-service. That last part hasn't been tried yet.",
  },
];
