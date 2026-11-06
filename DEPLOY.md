# DailyPour deployment progress

The static game is live at https://d3p3457c0mj96a.cloudfront.net/.
Its S3 origin is in us-east-2 with CloudFront origin path `/out`.
The backend deployment target remains us-east-1: two ECS/Fargate services,
ALB path routing, and private RDS PostgreSQL, without Redis or a NAT gateway.
These backend AWS resources have not been provisioned yet.

## Verified local production containers

From the repository root:

```powershell
$env:PATH = 'C:\Users\yadav\AppData\Local\Programs\DockerDesktop\resources\bin;' + $env:PATH
docker compose -f compose.yaml -f compose.backend.yaml build
docker compose -f compose.yaml -f compose.backend.yaml run --rm --no-deps score-service node dist/migrate.js
docker compose -f compose.yaml -f compose.backend.yaml up -d --wait puzzle-service score-service
```

Postgres must already be started with `docker compose up -d postgres`.
An existing walkthrough database must have its migrations adopted as described
in the score-service README; a fresh database uses the compiled migration command.

- Container puzzle API: http://127.0.0.1:3101/api/puzzles/daily
- Container score health: http://127.0.0.1:3102/health
- Container database readiness: http://127.0.0.1:3102/ready
- Source development servers can continue using ports 3001 and 3002.

The same score submission API and guest cookies work in the containers.
Secure cookies are enabled because these images use NODE_ENV=production; for
browser testing, put the services behind a local HTTPS proxy. Programmatic
smoke tests can retain and send the cookie explicitly without exposing it.

Both images use a digest-pinned official Node 22 Debian base. A build stage
compiles TypeScript and bundles the shared scoring implementation; the runtime
contains JavaScript and production dependencies only. Processes run as UID 1000,
with a read-only filesystem, writable temporary directory, and dropped Linux
capabilities in Compose. Migration execution is a separate command, not an
automatic operation performed by every service replica.

Compose's Postgres trust authentication is for local development only. AWS RDS
will require authenticated, encrypted connections and managed secret injection.

## Completed AWS checkpoint: private image registry

`infra/image-repositories.json` defines the `daily-pour-images` stack:

- `daily-pour-images-puzzle` and `daily-pour-images-score` repositories.
- Immutable image tags, SSE encryption, and basic scan-on-push.
- Untagged images expire after one day; tagged deployment images are retained.
- Repositories survive stack deletion to protect deployed image references.

`infra/image-deployment-policy.json` is the additional IAM policy for the current
agent. Repository write actions are scoped to `daily-pour-*` in this account and
us-east-1; ECR login requires a separate wildcard-resource permission. The policy
does not grant ECS, RDS, VPC, or IAM administration.

Both files passed AWS service validation. `DailyPourImages` is attached to
`daily-pour-agent`, and the `daily-pour-images` stack is CREATE_COMPLETE.
Both Linux/amd64 images were uploaded under `build-20261106T005010Z` and verified
ACTIVE in ECR. Exact digest-pinned image references are in `infra/backend-images.json`.
Basic scan-on-push is enabled; scan findings have not yet been reviewed.

The next checkpoint is ECS/Fargate, HTTP API Gateway, VPC, and private RDS provisioning.
The deployment permissions are managed by the `daily-pour-backend-access`
CloudFormation stack. A consolidated regional permission update was prepared
at the user's request after initial resource-scoping failures.

Deploy images with unique immutable version tags; use image digests in task
definitions. Verify migration tasks complete before starting score-service tasks.
The frontend API integration is implemented and the production build passes.
New static assets are uploaded; publish HTML only after backend readiness and
CloudFront API routing are confirmed.

## Costs and teardown

The $60 monthly budget is an account-wide notification, not an enforced cap.
ALB, Fargate, RDS, and IPv4 usage can incur ongoing charges when provisioned.
The full backend remains a temporary learning environment; review the concrete
resource configuration and current costs before creating those resources.
Do not delete the Postgres volume or retained repositories as routine cleanup.

## Prepared backend revision: no ALB

`infra/backend.json` now routes CloudFront API requests to an API Gateway HTTP
API. A private VPC link reaches the Fargate services using Cloud Map discovery.
Both services register A and SRV records so API Gateway can discover task IPs
and ports; the score service retains its private puzzle-service DNS lookup.
There are no ALB, target-group, listener, or CloudFront VPC-origin resources.

Tasks retain public IPv4 addresses only for outbound image pulls and AWS APIs,
without NAT. Application ingress is restricted to the VPC-link security group,
plus score-to-puzzle traffic. RDS remains in private subnets. API Gateway exposes
GET puzzle routes and POST score routes with a five-request/second throttle and
burst of ten. Guest authentication remains in the score service. CloudFront
must forward cookies and disable caching on score requests when connected.

The application database role uses IAM authentication and verified RDS TLS.
A separate migration task receives the RDS-managed owner password through ECS
native secret injection and creates the restricted application database role.
The rebuilt score image includes the public RDS CA bundle and is uploaded as
`iam-20261106T012152Z`, digest
`sha256:5b764f4432e3f367b4b2f95dc46d91756ce1e158d50ae7fbae1e38e2e9145bbd`.
Both the manifest and the backend template reference this image.

At 730 hours/month, previously checked us-east-1 rates put two Fargate tasks,
one db.t4g.micro RDS instance, and two task IPv4 addresses at about $37.00/month.
Database storage, API requests, Cloud Map, KMS, managed secrets, logs, transfers,
and existing account usage are additional. The $60 alert is not a spending cap.
The account's free plan rejected seven-day RDS backup retention. The learning
database therefore uses one-day retention and the eligible db.t4g.micro class.

Run `node scripts/prepare-backend-template.cjs` to render the readable source
into `infra/backend.deploy.json`, which fits the 51,200-byte inline limit.
The revised template passed cfn-lint 1.60.0 and AWS ValidateTemplate. These do
not prove account permissions or runtime health. The AWS Guard 3.2.1 full-rule
results are reviewed in `infra/SECURITY-REVIEW.md`; `infra/backend-validation.json`
lists the remaining production-policy findings. This is a documented learning
deployment, not a claim that every production compliance rule passes.

`infra/backend-access.json` manages the deployment policy and task boundary.
The user requested broad deployment control of the required backend services in
us-east-1 to avoid repeated permission repairs. IAM task-role creation remains
restricted to `/daily-pour/daily-pour-*` with the fixed permissions boundary;
PassRole is restricted to those ECS roles. Direct secret-value reads are not
granted to the deployment user. Access Analyzer reports no invalid actions in
the consolidated policy and warns about service-linked-role creation scope.

The first backend creation rolled back on API stage tagging. The failed stack
record was deleted with user approval. The retained encryption key, audit bucket,
and five log groups were imported into the replacement `daily-pour-backend`
stack using `infra/backend-import.json`. The replacement import completed.
The following update preserved successful resources when EC2 parent-VPC
permissions and API logging permissions failed. Retry with the consolidated
permissions and `DisableRollback: true`; no further stack deletion is required.
Services initially have desired count zero so migrations run before traffic.
