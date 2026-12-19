# 0024. A site goes back to its previous release on today's records

Date: 2026-12-18

## Context

A switch can be rolled back only while it is pending. Once a release is accepted the only way to undo it is a new
push: a revert, a build, a full deploy. When a release breaks something that worked, that is the slowest possible
first move. The previous release is still installed on the server and its Worker version is still held by
Cloudflare, so putting both back needs no build.

Three things make it costly to get wrong. A rollback of a pending switch restores the records snapshot taken at the
drain; after acceptance that snapshot would erase payments. An older build may not open a record file a newer build
has migrated. And the Worker and the origin must match: the public check requires the Worker's version and the
origin's commit together.

## Decision

**Going back is a deploy whose candidate is a kept release.** Ana ships release A (Worker version wA), then B (wB).
B breaks Sell. One command puts the site back on A:

1. The command reads from the site what is live (B, wB) and names it as the release to leave. The publisher asks
   the server which release it would go back to. The server answers A's commit, wA and the Worker version it last
   accepted, or refuses with its reason: something other than B is live, a switch is pending, nothing earlier is
   recorded or kept. Nothing has changed yet.
2. The server copies A's sources and build to a fresh candidate, without A's dependencies, its acceptance or what it
   cached while it ran, installs it as a deploy installs an upload, starts it as the trial server on a copy of
   today's records, and checks it exactly as a deploy checks a new release. A release that cannot run on today's
   records fails here, with the live server untouched.
3. From there it is the deploy's own switch, the same code: the drain, the stopped snapshot, the held start, one
   `versions deploy wA@100%`, the public check of Worker version, network and commit, the accept, the report. There
   is no build to scan and none is uploaded. A failure before the accept rolls back to B the way a failed deploy does. That restores the snapshot taken at this
   drain, a few minutes old and holding every payment, since a held server sells nothing.

The site ends on A's code and wA with every record written under B.

**Records never go back.** There is no path in this command that restores records older than its own drain. A
refusal, at the question or at the switch, rolls nothing back: the server refuses before it changes anything.

**A changed record schema refuses.** Every release carries `apps/web/src/server/record-schemas.json`, the schema
version of each record file as its own code creates it; a test fails when a store gains a migration without its
number raised there. The server compares the kept release's list with the live one's, file by file. If a file the
kept release opens has another version now, it refuses before anything is stopped and says which release changed
which file from which version to which: "release B changed purchases.sqlite from schema 2 to 3". A release without
the list (built before this decision) refuses too. The way
on is forward: revert on the branch, running the schema's own downgrade from its decision record first if the revert
cannot open the file. The trial start in step 2 is the second guard, for a schema change that forgot its version:
it catches a file the old build refuses to open, not one it opens and misreads.

**What is the previous release.** The server keeps a journal of what it accepted: commit, Worker version, time.
The line is written at the accept itself, the moment a release is enabled, so every way an accept can complete
writes it: the publisher's finish, a rollback that finds the release already enabled, the recovery timer. A deploy
that changes only the Worker adds a line too, so the previous release may be the same origin with an older Worker;
going back then moves the Worker alone and stops nothing. Every upload is a new Worker version, so a line equal to
an earlier one can only be a return to it, and it withdraws the commit and Worker version it left, on every line that
names them. The target is always the newest line that is not withdrawn and differs from what is live, so a second run never returns to the release just
left: it goes one further back if that release is still kept, else it refuses. A journal that does not end on the
live release refuses; one that cannot be written never fails an accepted release.

**The release to leave is named.** A deploy and going back share one queue, so a deploy can land between the press
and the run. The command names the commit and Worker version it read from the site; the publisher refuses when
another Worker is live or the server last accepted another, and the server when another commit is live.

**What is kept.** As before this decision: the live release, the one before it, and one older. After going back
those are A's new copy, B and the release before A; the folder A was copied from is removed at the accept.
A release stays until two newer ones are accepted, however long that takes. Cloudflare keeps Worker versions on its
own. A target whose folder is gone refuses. Disk: three installed releases as before, and during the switch the
candidate and the stopped snapshot, which the free-space check counts as it does for a deploy.

**The branch no longer matches the site, so the site holds deploys.** The branch still holds B, and any push to it,
or a deploy that was already waiting, would put B back with whatever else it carries. The server cannot tell a fix
from an unrelated change on top of B. So after going back it refuses every deploy, saying which release and Worker
version were withdrawn, until one is started by hand, once the branch no longer holds what broke (its revert, or
its fix), naming the hold it releases: Deploy website with "release hold" set to the withdrawn Worker version. The
name ties the release to this hold alone: an old run started again carries an older hold's name and releases
nothing. The withdrawn commit itself is refused even with the name. That deploy's accept ends the hold. A revert whose build inputs
equal A's switches no origin and still ends it. Going back again is not a deploy and is not held.

**Who may run it.** On the same word as a push to that branch. GitHub lets anyone with write access start it; it
runs in the branch's GitHub environment with the deploy's secrets and in the deploy's concurrency group, so the two
never overlap. GitHub keeps one waiting run for a group: going back replaces a deploy that was waiting, and a push
replaces a waiting run of this one. A replaced run changed nothing.

**A settings change is not crossed.** A Worker version carries its own secrets, so wA would bring back the values
it was uploaded with, and the public check reads none of them. The publisher reads the Worker's versions from
Cloudflare, page by page until it finds wA, and refuses unless every version made since came from an upload
(`workers/triggered_by` is "version_upload" in what Cloudflare returns, "upload" in its reference): a secret
change, a rollback, a promotion, a name not seen before, a version that names nothing, or a list it cannot read all
refuse. Cloudflare publishes no list of the names, so an unknown one refuses rather than passes. The origin's own settings file
is not versioned with a release: A runs on today's, and the trial start is what proves A starts on it.

**Old receiver.** The receiver is installed by hand. A publisher that asks an older receiver for the previous
release is refused by it and stops before touching the Worker.

**A site that is down can still go back.** That is when it is needed most, so nothing in the path needs the live
release to answer. The trial runs on the purchase backup when it is fresh; a server that died stopped writing
backups, and then nothing owns its file, so the file itself is copied. A server still running with stale backups
refuses, as a deploy always has. The command reads the release to leave from the site, and when the site names
nothing, from what the last finished run printed; it can also be named by hand. Whatever it names is checked
against what is really live. The kept release installs from the server's own package store first, where its
first install put every package, and asks the network only for one the store lost. An install can skip an optional
package and still succeed, so the candidate must end with exactly the packages the kept release has, or the switch
does not start.

**An answer lost after the server accepted.** When only the Worker moved and the connection dropped during the
finish, the publisher asks the server which Worker it last accepted. If it is the one just moved to, it stays.

## What it does not undo

Durable Object migrations, KV writes, a moved kasor.app address, and anything B wrote that A reads wrongly without
a schema change.

**A release that writes a new kind of row raises the file's schema version, by adding a migration, even one that
changes no table.** That is what makes the refusal work, and it is enforced twice: the older build refuses to open
a file whose version is above its own, and the list compared here names the release. The states of a Purchase and
of a checkout session cannot change silently: the tables themselves refuse a value outside their lists, so a new
state is a table change and a new version. What stays a rule and not a check is a new shape inside a text column
with no migration. The referral file is opened without a check of its tables, so there only the version protects.

A payment signed under B and confirmed under A is the case every deploy already has: the row is one A knows, a
held server answers "back in a moment", and the Purchase is settled from the chain when the payment finalizes.

## How to verify

`python3 -B -m unittest test_origin test_publish` in `scripts/deploy`, and `test/record-schemas.test.ts` in
`apps/web`. On beta, with the receiver installed: deploy A, deploy B, `scripts/deploy/back.sh beta`, read
`x-kasor-origin` from the site (A's commit), and count the purchase rows before and after. Then push anything to
beta: the deploy must be refused with the withdrawn release named, and pass when started by hand with the hold
released. The drill is also what proves the settings check against Cloudflare's real version list: it reads
`result.items`, `metadata.created_on` and `annotations["workers/triggered_by"]`. The first drill showed the
name an upload really carries, "version_upload", which the check first refused.
