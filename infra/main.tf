# Everything quizzage needs in a Google Cloud project that it shares with other small things. It only
# touches what is named here. How to use it: README.md in this folder.

terraform {
  required_version = ">= 1.8"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 7.0, < 8.0"
    }
  }
  # The bucket is given to `terraform init`, as this repository is public.
  backend "gcs" {
    prefix = "quizzage"
  }
}

provider "google" {
  project               = var.project_id
  region                = var.region
  billing_project       = var.project_id
  user_project_override = true
}

variable "project_id" {
  description = "The Google Cloud project."
  type        = string
}

variable "region" {
  type    = string
  default = "europe-west2"
}

variable "github_repository" {
  description = "The repository whose main branch may deploy, as owner/name."
  type        = string
}

variable "image" {
  description = "The first image to run. After that GitHub Actions brings the new ones."
  type        = string
}

data "google_project" "current" {}

locals {
  # Cloud Run's address for a service is known before the service is there.
  url = "https://quizzage-${data.google_project.current.number}.${var.region}.run.app"
}

resource "google_project_service" "required" {
  for_each = toset([
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "sts.googleapis.com",
  ])
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "images" {
  location      = var.region
  repository_id = "quizzage"
  format        = "DOCKER"

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions { keep_count = 5 }
  }
  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition { older_than = "604800s" }
  }
  depends_on = [google_project_service.required]
}

# The server -----------------------------------------------------------------------------------

resource "google_service_account" "server" {
  account_id   = "quizzage-run"
  display_name = "quizzage server"
  depends_on   = [google_project_service.required]
}

# The logs of games, so that one survives its server. They hold the names people typed.
resource "google_storage_bucket" "games" {
  name                        = "${var.project_id}-quizzage-games"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  lifecycle_rule {
    condition { age = 30 }
    action { type = "Delete" }
  }
}

resource "google_storage_bucket_iam_member" "server" {
  bucket = google_storage_bucket.games.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.server.email}"
}

# The quiz master's password. Its value is added by hand, so that it's never in Terraform's state.
resource "google_secret_manager_secret" "password" {
  secret_id = "quizzage-password"
  replication {
    auto {}
  }
  depends_on = [google_project_service.required]
}

resource "google_secret_manager_secret_iam_member" "server" {
  secret_id = google_secret_manager_secret.password.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.server.email}"
}

resource "google_cloud_run_v2_service" "server" {
  name                = "quizzage"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.server.email
    # A connection lasts an hour at most, and then the page makes a new one by itself.
    timeout = "3600s"
    # Every phone holds a connection for as long as it plays.
    max_instance_request_concurrency = 1000

    scaling {
      # A game lives in the memory of one server, so there is never a second one. It also means that
      # the bill has a ceiling, whoever calls.
      min_instance_count = 0
      max_instance_count = 1
    }

    containers {
      image = var.image
      resources {
        limits            = { cpu = "1", memory = "512Mi" }
        cpu_idle          = true
        startup_cpu_boost = true
      }
      env {
        name  = "QUIZZAGE_URL"
        value = local.url
      }
      env {
        name  = "QUIZZAGE_BUCKET"
        value = google_storage_bucket.games.name
      }
      env {
        name  = "QUIZZAGE_PROXIES"
        value = "1"
      }
      env {
        name = "QUIZZAGE_HOST_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.password.secret_id
            version = "latest"
          }
        }
      }
      startup_probe {
        timeout_seconds   = 1
        period_seconds    = 1
        failure_threshold = 30
        http_get { path = "/status" }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }
  depends_on = [
    google_secret_manager_secret_iam_member.server,
    google_storage_bucket_iam_member.server,
  ]
}

# Anyone may open it. Running a quiz takes the password, which the server asks for itself.
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.server.name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# GitHub Actions, without a key to lose ---------------------------------------------------------

resource "google_service_account" "deployer" {
  account_id   = "quizzage-deploy"
  display_name = "quizzage, from GitHub Actions"
  depends_on   = [google_project_service.required]
}

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "quizzage-github"
  display_name              = "quizzage on GitHub"
  depends_on                = [google_project_service.required]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "main-branch"
  attribute_condition                = "assertion.repository == '${var.github_repository}' && assertion.ref == 'refs/heads/main'"
  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
  }
  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "github" {
  service_account_id = google_service_account.deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}

resource "google_artifact_registry_repository_iam_member" "deployer" {
  repository = google_artifact_registry_repository.images.name
  location   = var.region
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_cloud_run_v2_service_iam_member" "deployer" {
  name     = google_cloud_run_v2_service.server.name
  location = var.region
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_service_account_iam_member" "deployer_runs_as_server" {
  service_account_id = google_service_account.server.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deployer.email}"
}

output "url" {
  value = local.url
}

# What .github/workflows/deploy.yml needs, as variables of the repository.
output "github_variables" {
  value = {
    GCP_PROJECT_ID                 = var.project_id
    GCP_REGION                     = var.region
    GCP_SERVICE_ACCOUNT            = google_service_account.deployer.email
    GCP_WORKLOAD_IDENTITY_PROVIDER = google_iam_workload_identity_pool_provider.github.name
    QUIZZAGE_URL                   = local.url
  }
}
