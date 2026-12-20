# Putting quizzage online

It runs on Google Cloud Run. `main.tf` makes everything it needs in a project of yours, and the project can hold other things too. The server stops when nobody is there, so it costs next to nothing between games.

## Once

You need `gcloud`, `terraform` and `docker`, and a project with billing. Use your own values:

```
export PROJECT=my-project REGION=europe-west2 REPO=me/quizzage
export GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token)
export IMAGE=$REGION-docker.pkg.dev/$PROJECT/quizzage/server:first
export TF_VAR_project_id=$PROJECT TF_VAR_github_repository=$REPO TF_VAR_image=$IMAGE
```

1. A place for Terraform to remember what it made:

   ```
   gcloud services enable cloudresourcemanager.googleapis.com serviceusage.googleapis.com storage.googleapis.com --project $PROJECT
   gcloud storage buckets create gs://$PROJECT-tfstate --project $PROJECT --location $REGION --uniform-bucket-level-access --public-access-prevention
   gcloud storage buckets update gs://$PROJECT-tfstate --versioning
   terraform -chdir=infra init -backend-config=bucket=$PROJECT-tfstate
   ```

2. The parts that have to be there before the server, then your password and the first image:

   ```
   terraform -chdir=infra apply -target=google_artifact_registry_repository.images -target=google_secret_manager_secret.password
   gcloud secrets versions add quizzage-password --project $PROJECT --data-file=-
   gcloud auth configure-docker $REGION-docker.pkg.dev
   docker build --platform linux/amd64 -t $IMAGE . && docker push $IMAGE
   ```

   The second line waits for you to type the password. Then press Ctrl-D twice.

3. The rest: `terraform -chdir=infra apply`. It prints the address.

4. For deploying from GitHub, set each of the `github_variables` it prints as a variable of the repository, with `gh variable set`.

## After that

- **Merging to `main` deploys.** It refuses while a game is going on. Run the job again when the game is over.
- **To change the password**, add another version as in step 2, then run the deploy job, so that the server starts again with it.
- **One server, always.** A game lives in its memory, so never raise `max_instance_count`.
- Its log of each game goes to a bucket within a few seconds, so a game survives its server. Logs are deleted after 30 days.
