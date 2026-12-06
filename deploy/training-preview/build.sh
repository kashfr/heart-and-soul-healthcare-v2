#!/usr/bin/env bash
set -euo pipefail

project=heart-soul-training-716694
region=us-east1
: "${PREVIEW_WEB_API_KEY:?Set the training Firebase web API key}"
: "${PREVIEW_WEB_APP_ID:?Set the training Firebase web app ID}"

repo=$(git rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse HEAD)
source_dir=$(mktemp -d)
trap 'rm -rf "$source_dir"' EXIT
git -C "$repo" archive "$commit" | tar -x -C "$source_dir"

build_id=$(gcloud builds submit "$source_dir" --project="$project" \
  --config="$source_dir/deploy/training-preview/cloudbuild.yaml" \
  --ignore-file="$source_dir/deploy/training-preview/upload.ignore" \
  --service-account="projects/$project/serviceAccounts/preview-build@$project.iam.gserviceaccount.com" \
  --substitutions="_SOURCE_COMMIT=$commit,_FIREBASE_API_KEY=$PREVIEW_WEB_API_KEY,_FIREBASE_APP_ID=$PREVIEW_WEB_APP_ID" \
  --suppress-logs --format='value(id)')
image="$region-docker.pkg.dev/$project/portal/training:$build_id"
echo "Built $image from $commit"
echo "To release the image to the existing training service:"
echo "gcloud run services update hs-training-preview --image=$image --region=$region --project=$project"
