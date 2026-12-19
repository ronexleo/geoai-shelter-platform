# Google Cloud & Gemini Deployment Guide

## 1. Google AI Pro Subscription vs. Gemini API & Google Cloud Billing

**Important distinction**: Google AI Pro (Google One), Gemini API billing, and Google Cloud Platform (GCP) billing are separate systems, but Google AI Pro includes **Google Developer Program** benefits:

- **Google AI Pro** includes **$10 USD/month in Google Cloud / GenAI developer credits** (credits roll over and each grant is valid for 12 months).
- You must **claim/link** them manually — this platform has **NOT** activated any paid GCP billing or services on your behalf.

### How to Claim Your Credits & Get a Gemini API Key
1. Open [Google AI Studio](https://aistudio.google.com/) signed into the same Google Account that holds your **Google AI Pro** subscription.
2. Go to **Billing** in AI Studio to link a billing account and apply your monthly promotional credits (or use the free tier where available).
3. Go to **API Keys → Create API Key** and restrict the key to the Generative Language API.
4. Add the key **only** to `backend/.env` (never in frontend code):
   ```env
   GEMINI_API_KEY=AIza...
   GEMINI_MODEL=gemini-4-hydrogen
   ```

---

## 2. Expected Monthly Cost Breakdown (Before Enabling Paid GCP Resources)

Do **not** enable paid GCP resources until you review these estimates:

| Service | Free / Low-Cost Option | Paid Production Estimate |
|---|---|---|
| **Cloud Run** (FastAPI + Frontend) | Free tier: 2M requests, 180k vCPU-s, 360k GiB-s/mo | ~$0–$15/mo for low/medium traffic (`min-instances=0`) |
| **PostgreSQL + PostGIS** | **Supabase Free Tier** (already provisioned for dev: `$0/mo`) | **Cloud SQL for PostgreSQL** (`db-f1-micro` or `db-custom-1-3840`): ~$10–$55/mo + storage & backups |
| **Cloud Storage** (inspection PDFs) | 5 GB Standard free tier (us-regions) | ~$0.02/GB/mo |
| **Firebase Authentication** | Free up to 50,000 MAUs (Email/Google) | Free for most deployments |
| **Gemini API** (`gemini-4-hydrogen`) | Covered by free tier / AI Pro $10/mo credits | Pay-per-token beyond credits |
| **MapLibre + OpenFreeMap + OSRM** | `$0/mo` (no Google Maps Platform charges) | Self-host OSRM on a VM (~$20–$40/mo) for high volume |

---

## 3. Deploying to Google Cloud Run (Step-by-Step)

### Prerequisites
- Install the [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) and run `gcloud auth login`.
- Create separate GCP projects for `dev` and `prod` (e.g. `geoai-shelter-prod`).

### Step A — Enable APIs & Create Least-Privilege Service Account
```bash
export PROJECT_ID=geoai-shelter-prod
export REGION=asia-south1

gcloud config set project $PROJECT_ID
gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com sqladmin.googleapis.com storage.googleapis.com

gcloud iam service-accounts create geoai-backend-sa \
  --display-name="GeoAI Backend Service Account"

# Least-privilege IAM: Secret Manager accessor, Cloud SQL client, Storage object user
for ROLE in roles/secretmanager.secretAccessor roles/cloudsql.client roles/storage.objectUser; do
  gcloud projects add-iam-policy-binding $PROJECT_ID \
    --member="serviceAccount:geoai-backend-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="$ROLE"
done
```

### Step B — Provision Cloud SQL (PostgreSQL 16 + PostGIS) with Automated Backups
*(Skip if keeping Supabase PostgreSQL + PostGIS)*
```bash
gcloud sql instances create geoai-pg \
  --database-version=POSTGRES_16 \
  --region=$REGION \
  --tier=db-custom-1-3840 \
  --backup-start-time=02:00 \
  --enable-point-in-time-recovery

gcloud sql databases create geoai --instance=geoai-pg
gcloud sql users create geoai_app --instance=geoai-pg --password="STRONG_RANDOM_PASSWORD"
```
Enable PostGIS (`CREATE EXTENSION IF NOT EXISTS postgis;`) and run migrations:
```bash
python -m app.database.migrate
```

### Step C — Store Secrets in Secret Manager
```bash
printf '%s' "$DATABASE_URL" | gcloud secrets create geoai-database-url --data-file=-
printf '%s' "$JWT_SECRET"   | gcloud secrets create geoai-jwt-secret --data-file=-
printf '%s' "$GEMINI_API_KEY" | gcloud secrets create geoai-gemini-key --data-file=-
```

### Step D — Build & Deploy Container to Cloud Run
```bash
gcloud run deploy geoai-shelter \
  --source . \
  --region $REGION \
  --service-account "geoai-backend-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --allow-unauthenticated \
  --set-env-vars "ENVIRONMENT=production,DEMO_MODE=false,DB_SSL=require,STORAGE_BACKEND=gcs,GCS_BUCKET=geoai-inspections-${PROJECT_ID}" \
  --set-secrets "DATABASE_URL=geoai-database-url:latest,JWT_SECRET=geoai-jwt-secret:latest,GEMINI_API_KEY=geoai-gemini-key:latest" \
  --min-instances 0 --max-instances 5 --memory 1Gi --cpu 1
```

### Step E — Health Checks & Monitoring
- Configure a Cloud Monitoring Uptime Check targeting `https://<your-cloud-run-url>/api/health` every 1 minute.
- Alert on HTTP != 200 or `database.connected == false`.
- Cloud Run automatically serves HTTPS with managed TLS certificates.
