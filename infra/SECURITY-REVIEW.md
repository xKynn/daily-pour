# DailyPour temporary backend security review

Scope: the no-ALB template in `backend.json`, deployed only in us-east-1.
The full AWS Guard registry is a production-oriented rule set. Its raw findings
remain recorded in `backend-validation.json`; they are not a claim of compliance.

## Findings reviewed for this learning deployment

- Outbound HTTPS and the public subnet default route are required for ECR,
  CloudWatch, and AWS APIs without NAT or paid interface endpoints. There is no
  public task ingress: only API-link security-group references can reach port
  3000, plus score-to-puzzle requests. Database ingress is score-only on 5432.
- RDS is deliberately Single-AZ. Enhanced monitoring is omitted to reduce cost;
  PostgreSQL logs and ordinary RDS metrics remain available. This is not an HA
  production deployment. The account's free plan requires the eligible micro
  instance class and a shorter backup window; this template uses one-day
  retention. Backups, encryption, forced TLS, and deletion protection
  are configured. Owner and app usernames are identifiers, not passwords.
  `ManageMasterUserPassword` uses RDS-managed credentials encrypted under KMS;
  the agent never reads the value. ECS injects it only into the migration task.
- The audit bucket explicitly uses private ACLs, all four public-access blocks,
  encryption, versioning, and an HTTPS-deny bucket policy covering bucket and
  objects. Object Lock and cross-region replication are deliberately omitted.
  This logs-only bucket has no recursive access-log destination.
- CloudTrail records regional management events with log-file validation,
  encrypted by the template's KMS key. Guard's literal-value checks do not
  resolve that key's GetAtt ARN. Multi-region management events, S3 data events,
  and a duplicate CloudWatch trail sink are outside this temporary backend scope.
- Resource names incorporate StackName for environment isolation. Explicit IAM
  role names and the fixed boundary enable scoped deployment authorization.
  Inline workload policies are stack-owned and bounded by the admin-owned
  permissions boundary. ECR authorization requires Resource `*`; image reads,
  log writes, migration secret reads, and database connections are scoped by
  each workload policy. The ordinary score task cannot read the owner secret.

## API and data limitations

The puzzle API is public. Guest-session creation is intentionally public; score
submissions require a random HttpOnly Secure SameSite=Lax session cookie. POST
Origin checks and JSON validation apply in the app. API Gateway throttles this
learning endpoint, but throttles and budgets are not enforced dollar caps.
No cookies or request bodies are included in API access logs.

The browser reports the measured volume. The server controls puzzle targets,
scoring, idempotency, and first-attempt ranking, but this does not prevent a
modified client from claiming an arbitrary in-range volume. Do not describe
this as cheat-proof scoring or use it for prizes.

CloudFront must disable API caching and forward cookies, Origin, query strings,
and JSON requests. API Gateway uses HTTPS externally and private HTTP through
the VPC link; database connections always validate the RDS CA bundle.
