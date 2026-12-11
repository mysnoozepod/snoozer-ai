# Ascension security and release

See the [closeout record](OPERATION_ASCENSION_CLOSEOUT.md) for the active development release and current evidence. The findings below describe the original checkpoint.

## Security findings

| Severity | Boundary | Evidence and candidate disposition |
| --- | --- | --- |
| High | Raw session context | The gateway registered an unauthenticated read route and the handler accepted unrestricted changes. The candidate retires both raw operations. The first 14 days reviewed showed no callers in gateway and Lambda logs, and no active client references were found in either repository lineage. |
| High | Administrative maintenance | The reindex handler previously skipped the check when the key was empty. The candidate rejects missing configuration and incorrect credentials before invoking indexing. |
| High | Guest and visit authentication | The candidate requires an existing profile for a recognized Snooze Code and carries an expected visit ID from current clients. Public unconditional visit rotation is removed. A scoped capability issued at verified check-in must be enforced across protected routes before production promotion. |
| High | Device WebSocket authorization | The named dev gateway connects without an authorizer. Candidate non-development connections require a gateway-verified device, environment and expiration. Subscriptions and broadcast scope enforce that binding. Deploying a real authorizer and proving revocation and installed-device handoffs remain release gates. |
| Medium | Origin policy | The Lambda accepts exact configured browser origins. API Gateway still serves preflight using its configured origin list, including a local development origin. Gateway enforcement is a separate release control. |
| Medium | Diagnostic privacy | The common Lambda logger removes known identity and credential fields. Malformed JSON logs no longer contain request fragments. Historical logs and separate logging implementations still need review, together with the owner’s retention policy. |
| High/Critical | Dependency advisories | Legacy frontend runtime and build dependencies reported eight advisories. Patched React Router, Vite and transitive versions reduced the npm audit result to zero at the time of assessment. |
| Review required | Archived preview access value | A redacted source scan detected an access value in an old storefront HTML snapshot. The candidate redacts that field at the branch tip. The value is retained in earlier Git history. The Shopify owner should confirm the scope, current validity and any necessary rotation before a publication uses the snapshot. |

## Threat boundaries and gates

The showroom and storefront are public browser clients. Origin policy controls browser sharing. Verified visit and device credentials must control protected data and actions. API Gateway and Lambda authorize requests before reading DynamoDB state or invoking expensive tools. Device events require per-device identity and zone scope before distribution, and the model can only request allowlisted, validated reads. Shopify and checked configuration maps govern commerce, and a shopper’s explicit intent remains required for a purchase action.

Review IAM and storage policies before enforcing the next authorization layer. The station browser should receive a scoped, short-lived capability from verified enrollment or check-in. Guest visit authorization should remain scoped to one verified visit and station session, and expire or revoke independently from durable customer history. Explicit action allowlists and revision checks still govern mutations. Test on isolated resources and enrolled devices before enabling enforcement on the shared gateway.

## Release engineering

Build from the verified showroom lineage on the dedicated Ascension branch. Shopify theme assets and publication have an independent history on main and in Shopify. The shared Snoozer backend must pass both showroom and website contract checks. Keep the immutable Lambda version, frontend cache revision, Git commit, Academy version and cloud artifact hash in each release entry.

Use clean Node.js 24 dependency installs, deterministic CI, redacted credential scanning and a production frontend build. Test the packaged backend with experimental ESM loading disabled so the conversation service and Academy still initialize. For staging, package the installed frontend in the documented review mode with `index.html` at ZIP root. Verify the dashboard job and the served build marker, then check actual kiosk routing in a browser.

Publish a candidate to the private rehearsal Lambda for live-model checks. Hold broad deployment until session and WebSocket authorization, full regression, certification, operational monitoring and product authority gates are evidenced. The public HTTP API currently targets the unqualified function, so changing that function’s code alters live staging immediately. A reversible release needs a compatible immutable package and Amplify job verified first. The shared development release now uses a dedicated alias and scoped gateway routes. Its candidate publishes and historical legacy resources are separate from that alias.

## Physical handoff

The lab needs to exercise device enrollment, revoked credentials, backgrounding, reconnect, stale and duplicate events, and zone isolation before it drives shared hardware. Run the four station experiences with the assembled kiosks and speakers. Synthetic tests can cover response and route behavior. Bed movement, door controller trust, sensor readiness and customer-present timing require installed equipment.
