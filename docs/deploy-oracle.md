# Deploy to Oracle Cloud Always Free

The Studio ships as one self-contained Docker image (Next.js standalone +
headless Chrome for export + the knowledge shelf). The only runtime cost is
your OpenAI key — Oracle's Always Free tier is $0 with no expiry.

## What the image needs (and why)

| Requirement | Reason |
|---|---|
| Always-on container, not serverless | SSE chat streams + file-based state |
| Persistent disk (2 named volumes) | `data/` (carousels, prompt store, traces, gateway log) and `public/uploads` (reference images) |
| ~1 GB RAM free at export time | Export renders slides in headless Chrome |
| `OPENAI_API_KEY` at runtime | Passed via `-e` / compose env — never baked into the image (`.env*` is dockerignored) |

## 1. Create the VM

1. Oracle Cloud → **Create a VM instance** → image **Ubuntu 24.04** → shape **VM.Standard.A1.Flex** (Ampere ARM): 1 OCPU / 6 GB RAM minimum; 4/24 if capacity allows — Always Free either way.
2. Networking: the default VCN/security list allows SSH (22). Add an **ingress rule for port 3000** (or run the app on 80).
3. SSH in as `ubuntu`.

```bash
# 2. Install Docker (Oracle's Ubuntu image)
sudo apt-get update && sudo apt-get install -y docker.io
sudo usermod -aG docker $USER && newgrp docker

# 3. Get the sources (public repos; use a token if private)
git clone https://github.com/shivaram19/adinath-growth-platform.git adinath
git clone https://github.com/shivaram19/open-carrusel.git adinath/open-carrusel

# 4. Build (context = parent repo — the knowledge shelf ships with the app)
cd adinath
docker build -f open-carrusel/Dockerfile -t adinath-studio .

# 5. Run
docker run -d --name studio --restart unless-stopped \
  -p 3000:3000 \
  -e OPENAI_API_KEY=sk-your-key \
  -e AI_MODEL=gpt-4o-mini \
  -v studio-data:/srv/open-carrusel/data \
  -v studio-uploads:/srv/open-carrusel/public/uploads \
  adinath-studio
```

Open `http://<vm-public-ip>:3000` — the Studio, with the Observatory.

(Equivalent: `cd adinath/open-carrusel && OPENAI_API_KEY=sk-... docker compose up -d --build`.)

## Operations

```bash
docker logs -f studio          # app logs
docker exec -it studio sh      # shell inside (data at /srv/open-carrusel/data)
# backup the state volumes:
docker run --rm -v studio-data:/d -v $PWD:/out ubuntu tar czf /out/studio-data.tgz -C /d .
```

**Updates**: `git pull` both repos → `docker build` again → `docker stop studio && docker run …` (volumes keep state; the prompt store, traces, and carousels survive).

## What does NOT run in the container (by design)

- **`POST /api/doctor` / "Run doctor"** returns 503 *"doctor runner is operator-side"* — the verify scripts are operator tooling (they compile TS with the repo's dev dependencies). Run `npm run doctor` on the operator machine; the deployed Observatory reads caches and traces fine.
- **`eval:prompts` / `promote:prompt`** — same: run on the operator machine, then copy `data/prompts/base.json` + `data/eval-reports/` into the volume if you want the deployment to see them.
- **Pre-flight checks** (the seven doctors) should be green on the operator machine before you build: `npm run doctor`.

## Verified vs. not yet verified

- ✅ `npm run build` with `output: "standalone"` — clean; `server.js` boots and serves `/`, `/api/chat/check` (reports `available:false` without a key), home footer, and the doctor POST.
- ✅ Docker image **build** is unverified here (this machine's docker daemon needs sudo) — the first `docker build` runs on the VM. If a stage fails, the most likely culprit is a changed package name in the Chrome apt list; `docker build` output names it directly.
- ✅ Doctor-route deployment honesty guard (`node_modules/typescript` presence) verified both ways: runs locally, 503s in the slim image.
