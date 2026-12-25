variable "do_token" {
  type        = string
  sensitive   = true
  description = "DigitalOcean API token. From the CI secret store as TF_VAR_do_token — never a file."
}

variable "spaces_access_id" {
  type        = string
  sensitive   = true
  description = "Spaces access key. Separate from the API token."
}

variable "spaces_secret_key" {
  type      = string
  sensitive = true
}

variable "region" {
  type        = string
  default     = "fra1"
  description = "Frankfurt — closest DO region to Tunisia, and keeps data in the EU."
}

variable "certificate_name" {
  type        = string
  description = "Name of the DigitalOcean-managed TLS certificate."
}

variable "ssh_key_fingerprints" {
  type        = list(string)
  default     = []
  description = "Keys already uploaded to the account."
}

variable "ssh_source_addresses" {
  type        = list(string)
  default     = []
  description = "CIDRs permitted to reach SSH. Staging allows the office range; production allows none."
}

variable "allowed_origins" {
  type        = list(string)
  description = "Origins permitted to upload POD media directly. Never '*'."
}

variable "deploy_ssh_public_keys" {
  type        = list(string)
  default     = []
  description = "Public half of the key the deploy workflow signs in with."
}
