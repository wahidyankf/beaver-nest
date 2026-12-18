#!/usr/bin/env bash
# Verifies the root ./retriever wrapper without a network. A stand-in curl serves a fixture archive, a stand-in uname
# names a platform, and a fake executable records how it was called, what environment it received, and what catalog it
# read. Every case runs against a fixture copy of the wrapper and its pin, which the test creates and removes, so the
# checkout under test is never written. The test never opens an environment file; the fixture env file it writes is its
# own, under the temporary directory.
#
# The wrapper finds its stand-in tools through RETRIEVER_TEST_TOOL_PATH. The cases check that the fake executable never
# receives that seam, or any other RETRIEVER_*, LD_*, or DYLD_* variable, and that it receives only the allowlist. RETRIEVER_READ_ONLY=1 is the one RETRIEVER_* name it may receive, and only in default mode.
set -euo pipefail
unset CDPATH

repo=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
[[ -f "$repo/retriever" ]] || {
	printf 'FAIL: the retriever wrapper is missing\n' >&2
	exit 1
}
work=$(mktemp -d "${TMPDIR:-/tmp}/retriever-test.XXXXXX")
work=$(CDPATH='' cd -- "$work" && pwd -P)
trap 'rm -rf -- "$work"' EXIT HUP INT TERM
# Relative writes land in the temporary directory, never in whatever directory the test was started from.
self=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/$(basename -- "${BASH_SOURCE[0]}")
cd -- "$work"

failures=0
fail() {
	printf 'FAIL: %s\n' "$1" >&2
	failures=$((failures + 1))
}

# host_target: the platform this test runs on, named as the pin names it.
host_target() {
	local os arch
	case "$(uname -s)" in
	Darwin) os=darwin ;;
	Linux) os=linux ;;
	*) return 1 ;;
	esac
	case "$(uname -m)" in
	x86_64 | amd64) arch=amd64 ;;
	arm64 | aarch64) arch=arm64 ;;
	*) return 1 ;;
	esac
	printf '%s-%s\n' "$os" "$arch"
}

example_url='https://outline.example.test'
host=$(host_target)
keys=(darwin-amd64 darwin-arm64 linux-amd64 linux-arm64)
if [[ $host == linux-amd64 ]]; then
	other=darwin-arm64
else
	other=linux-amd64
fi
fixture="$work/repo"
wrapper_dir="$fixture"
shims="$work/shims"
freebsd="$work/shims-freebsd"
cache="$work/cache"
record="$work/record"
curl_record="$work/curl-record"
curl_serve="$work/curl-serve"
output="$work/output"
status=0
run_env=()
mkdir -p -- "$shims" "$freebsd" "$work/home" "$work/tmp" "$work/elsewhere"

# Stand-in curl: records the URL and the environment it ran with, then copies the archive named in curl_serve to the -o
# target. Its paths are written in now, because the environment it runs with carries no test variables.
cat >"$shims/curl" <<EOF
#!/usr/bin/env bash
out=""
prev=""
url=""
for arg in "\$@"; do
	if [[ \$prev == -o ]]; then
		out=\$arg
	fi
	prev=\$arg
	url=\$arg
done
printf '%s\n' "\$url" >>"$curl_record"
env >"$curl_record.env"
cp -- "\$(cat -- "$curl_serve")" "\$out"
EOF

# Stand-in uname for a platform the release does not publish.
cat >"$freebsd/uname" <<'EOF'
#!/usr/bin/env bash
printf 'FreeBSD\n'
EOF
chmod 0755 "$shims/curl" "$freebsd/uname"

# write_fake FILE: the fake release executable. It reports the pinned identity. For any other invocation it records the
# arguments (the catalog shown as <catalog>), a copy, mode, and path of the catalog it read, and its whole environment.
# It exits with the status in fake-exit, when one is set.
write_fake() {
	cat >"$1" <<EOF
#!/usr/bin/env bash
record=$record
line=""
prev=""
for arg in "\$@"; do
	if [[ \$prev == --catalog ]]; then
		cp -- "\$arg" "\$record.catalog"
		mode=\$(stat -c %a "\$arg" 2>/dev/null || stat -f %Lp "\$arg")
		printf '%s\n' "\$mode" >"\$record.mode"
		printf '%s\n' "\$arg" >"\$record.path"
		line="\${line}[<catalog>] "
	else
		line="\${line}[\${arg}] "
	fi
	prev=\$arg
done
printf '%s\n' "\$line" >>"\$record"
env | LC_ALL=C sort >"\$record.env"
if [[ \$# -eq 1 && \$1 == --version ]]; then
	printf 'retriever 0.3.0\nALPHA: expect breaking changes\n'
	exit 0
fi
exit "\$(cat -- "$work/fake-exit" 2>/dev/null || printf 0)"
EOF
}

# One fake executable per platform. Each carries its own comment line, so the four binary digests differ.
for key in "${keys[@]}"; do
	write_fake "$work/fake-$key"
	printf '# platform %s\n' "$key" >>"$work/fake-$key"
	chmod 0755 "$work/fake-$key"
done
write_fake "$work/fake-tampered"
printf '# altered after the pin was taken\n' >>"$work/fake-tampered"
chmod 0755 "$work/fake-tampered"

digest_of() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | awk '{ print $1 }'
	else
		shasum -a 256 "$1" | awk '{ print $1 }'
	fi
}

# make_archive NAME SOURCE [extra]: packs SOURCE as the one executable named retriever, and notes.txt beside it when extra
# is given.
make_archive() {
	local dir="$work/pack-$1"
	rm -rf -- "$dir"
	mkdir -p -- "$dir"
	cp -- "$2" "$dir/retriever"
	chmod 0755 "$dir/retriever"
	printf 'notes\n' >"$dir/notes.txt"
	if [[ -n "${3-}" ]]; then
		COPYFILE_DISABLE=1 tar -czf "$work/$1.tar.gz" -C "$dir" retriever notes.txt
	else
		COPYFILE_DISABLE=1 tar -czf "$work/$1.tar.gz" -C "$dir" retriever
	fi
}
for key in "${keys[@]}"; do
	make_archive "$key" "$work/fake-$key"
done
make_archive tampered "$work/fake-tampered"
make_archive extra "$work/fake-$host" extra
good=$(digest_of "$work/$host.tar.gz")

# pin_text VERSION [OMITTED]: a complete fixture pin. Each archive digest and binary digest comes from the fixture files.
# OMITTED names one key to leave out; an archive key also drops its binary key, because the pin names both.
pin_text() {
	local key
	printf '# fixture pin\n'
	printf 'version=%s\n' "$1"
	for key in "${keys[@]}"; do
		if [[ $key != "${2-}" ]]; then
			printf '%s=%s\n' "$key" "$(digest_of "$work/$key.tar.gz")"
		fi
	done
	for key in "${keys[@]}"; do
		if [[ binary-$key != "${2-}" ]]; then
			printf 'binary-%s=%s\n' "$key" "$(digest_of "$work/fake-$key")"
		fi
	done
}

# pin_with KEY VALUE: the fixture pin with the line for KEY replaced by VALUE.
pin_with() {
	pin_text v0.3.0 | sed "s|^$1=.*|$1=$2|"
}

# use_serve PATH: the archive the stand-in curl copies from now on.
use_serve() {
	printf '%s\n' "$1" >"$curl_serve"
}

# fake_exit STATUS: the status the fake executable exits with on its next run.
fake_exit() {
	printf '%s\n' "$1" >"$work/fake-exit"
}

# reset_fixture: a fresh copy of the wrapper, the good pin, no catalog or env file, and an empty cache. The URL comes from
# the process environment by default, as an example host.
reset_fixture() {
	rm -rf -- "$fixture" "$cache" "$curl_record" "$curl_record.env" "$work/fake-exit" "$work/tmp"
	mkdir -p -- "$fixture" "$cache" "$work/tmp"
	chmod 0700 -- "$cache"
	cp -- "$repo/retriever" "$fixture/retriever"
	chmod 0755 "$fixture/retriever"
	pin_text v0.3.0 >"$fixture/retriever.lock"
	rm -f -- "$record" "$record.catalog" "$record.mode" "$record.path" "$record.env" "$output"
	use_serve "$work/$host.tar.gz"
	wrapper_dir="$fixture"
	run_env=("OUTLINE_URL=$example_url")
}

clear_record() {
	rm -f -- "$record" "$record.catalog" "$record.mode" "$record.path" "$record.env"
}

# run ARG...: runs the wrapper from another directory with a clean environment. The stand-ins come first on its tool
# PATH, and the cache sits in the test's own directory. run_env is applied last, so a case can add or override a name.
run() {
	status=0
	(cd -- "$work/elsewhere" && env -i PATH=/usr/bin:/bin HOME="$work/home" TMPDIR="$work/tmp" \
		RETRIEVER_INSTALL_CACHE="$cache" RETRIEVER_TEST_TOOL_PATH="$shims:/usr/bin:/bin" \
		${run_env[@]+"${run_env[@]}"} "$wrapper_dir/retriever" "$@") >"$output" 2>&1 || status=$?
}

# argv_line ARG...: the line the fake writes for an invocation with these arguments.
argv_line() {
	local line="" arg
	for arg in "$@"; do
		line="${line}[${arg}] "
	done
	printf '%s\n' "$line"
}

# expect_exec NAME WANT ARG...: the wrapper exits 0, the last record line is WANT, and any catalog it read is gone.
expect_exec() {
	local name=$1 want=$2 got path
	shift 2
	clear_record
	run "$@"
	if [[ $status != 0 ]]; then
		fail "$name: exit $status: $(head -n 3 -- "$output")"
		return 0
	fi
	if [[ ! -f $record ]]; then
		fail "$name: the executable did not run"
		return 0
	fi
	got=$(tail -n 1 -- "$record")
	[[ $got == "$want" ]] || fail "$name: ran with [$got], expected [$want]"
	if [[ -f $record.path ]]; then
		path=$(cat -- "$record.path")
		[[ ! -e $path ]] || fail "$name: the catalog outlived the run"
	fi
	return 0
}

# expect_runs NAME ARG...: a command that reads the catalog gets the catalog and env-file paths first.
expect_runs() {
	local name=$1
	shift
	expect_exec "$name" "$(argv_line --catalog '<catalog>' --env-file "$wrapper_dir/.env.local" "$@")" "$@"
}

# expect_bare NAME ARG...: a command that needs no catalog gets only the caller's arguments, and no catalog is written.
expect_bare() {
	local name=$1
	shift
	expect_exec "$name" "$(argv_line "$@")" "$@"
	[[ ! -e $record.catalog ]] || fail "$name: a catalog was written for a command that needs none"
}

# expect_catalog NAME ENDPOINT: the catalog the CLI read is exactly the one outline source, with ENDPOINT.
expect_catalog() {
	local name=$1 endpoint=$2
	printf 'version: 1\nsources:\n  - id: ose-outline\n    kind: outline\n    endpoint: %s\n    credential_env: OUTLINE_API_KEY\n' \
		"$endpoint" >"$work/want-catalog"
	if [[ ! -f $record.catalog ]]; then
		fail "$name: no catalog was read"
		return 0
	fi
	cmp -s -- "$record.catalog" "$work/want-catalog" || fail "$name: the catalog differs from the expected source"
	[[ $(cat -- "$record.mode") == 600 ]] || fail "$name: the catalog is not mode 0600"
}

# expect_refused NAME STATUS ARG...: the wrapper exits with STATUS, names itself on stderr, and runs no executable.
expect_refused() {
	local name=$1 want=$2
	shift 2
	clear_record
	run "$@"
	[[ $status == "$want" ]] || fail "$name: exit $status, expected $want"
	[[ ! -e $record ]] || fail "$name: the executable ran"
	grep -Fq '[retriever]' "$output" || fail "$name: no refusal named the wrapper"
	return 0
}

# expect_identity_refused NAME ARG...: the wrapper exits 125 with an identity refusal that names the wrapper, and the
# executable was asked only its identity: no other command ran.
expect_identity_refused() {
	local name=$1
	shift
	clear_record
	run "$@"
	[[ $status == 125 ]] || fail "$name: exit $status, expected 125"
	grep -Fq '[retriever]' "$output" || fail "$name: no refusal named the wrapper"
	grep -Fq 'identity' "$output" || fail "$name: the refusal does not name the identity"
	if [[ -f $record ]] && grep -Evq '^\[--version\] $' -- "$record"; then
		fail "$name: the executable ran a command after its identity did not match"
	fi
	return 0
}

# assert_child_env_clean NAME: the fake executable's environment holds no seam, loader, PATH, or endpoint variable, and no
# name outside the allowlist. Bash adds PWD, SHLVL, and _ to every child, so those three are not counted.
assert_child_env_clean() {
	local leaked extra
	leaked=$(grep -E '^(RETRIEVER_|LD_|DYLD_|PATH=|OUTLINE_URL=)' -- "$record.env" | grep -Fvx 'RETRIEVER_READ_ONLY=1' || true)
	[[ -z $leaked ]] || fail "$1: the executable received [$(printf '%s' "$leaked" | sed 's/=.*/=.../' | tr '\n' ' ')]"
	extra=$(grep -Ev '^(HOME|TMPDIR|LANG|LC_ALL|TERM|XDG_CACHE_HOME|XDG_CONFIG_HOME|NO_COLOR|OUTLINE_API_KEY|RETRIEVER_READ_ONLY|PWD|SHLVL|_)=' -- "$record.env" || true)
	[[ -z $extra ]] || fail "$1: the executable received a name outside the allowlist"
}

# malformed NAME TEXT: the pin is TEXT, and the wrapper must refuse with 125 without running anything.
malformed() {
	reset_fixture
	printf '%s\n' "$2" >"$fixture/retriever.lock"
	expect_refused "$1" 125 sources list
}

# bad_url NAME VALUE: a process OUTLINE_URL that is not a bare https host is refused, and its value is never echoed.
bad_url() {
	reset_fixture
	run_env=("OUTLINE_URL=$2")
	expect_refused "$1" 125 sources list
	if grep -Fq 'SECRET-MARKER' "$output"; then
		fail "$1: the refusal echoed the URL"
	fi
}

# 1. Commands on the read-only allowlist reach the CLI. Identity and help need no catalog; the rest get one.
allowed=(
	--version
	-V
	--help
	-h
	help
	"help outline documents"
	"sources list"
	"document get abc123"
	"outline tree"
	"outline auth whoami"
	"outline installation get"
	"outline collections list"
	"outline collections info abc123"
	"outline collections documents abc123"
	"outline collections memberships abc123"
	"outline collections group-memberships abc123"
	"outline documents get abc123"
	"outline documents list"
	"outline documents search term"
	"outline documents search-titles term"
	"outline documents archived"
	"outline documents children abc123"
	"outline documents deleted"
	"outline documents drafts"
	"outline documents insights abc123"
	"outline documents memberships abc123"
	"outline documents group-memberships abc123"
	"outline documents users abc123"
	"outline documents viewed"
	"outline comments get abc123"
	"outline comments list"
	"outline revisions get abc123"
	"outline revisions list"
	"outline users get abc123"
	"outline users list"
	"outline groups get abc123"
	"outline groups list"
	"outline groups members abc123"
	"outline templates get abc123"
	"outline templates list"
	"outline pins get abc123"
	"outline pins list"
	"outline stars list"
	"outline shares get abc123"
	"outline shares list"
	"outline subscriptions get abc123"
	"outline subscriptions list"
	"outline relationships get abc123"
	"outline relationships list"
	"outline attachments list"
	"outline events list"
	"outline views list"
	"outline reactions list"
	"outline suggestions mention abc123"
	"outline searches list"
	"-o json sources list"
	"--output json outline collections list"
	"--color never outline documents search term"
	"outline documents --help"
	"outline documents list --help"
	"outline documents search --query delete"
)
reset_fixture
for entry in "${allowed[@]}"; do
	read -r -a words <<<"$entry"
	case "$entry" in
	-V | --version | -h | --help | help | "help "*) expect_bare "allowed: $entry" "${words[@]}" ;;
	*) expect_runs "allowed: $entry" "${words[@]}" ;;
	esac
done

# 2. Everything else is refused with 126 before the CLI starts. outline export writes files, so it is refused here.
denied=(
	serve
	mcp
	"connector list"
	"kiwi list"
	"jira list"
	"api-keys list"
	"oauth-providers list"
	"authentication-providers list"
	"integrations list"
	"webhook-subscriptions list"
	"teams list"
	"teams delete abc123"
	"imports list"
	"file-operations list"
	"access-requests list"
	"notifications list"
	"emojis list"
	"user-memberships list"
	"group-memberships list"
	"installation update"
	"outline installation list"
	"outline installation"
	"outline auth logout"
	"outline export"
	"outline export abc123 --out somewhere"
	"-o json outline export abc123 --out somewhere"
	"outline revisions export abc123"
	"outline collections export abc123"
	"outline collections export-all"
	"outline collections create"
	"outline collections update abc123"
	"outline collections delete abc123"
	"outline collections move abc123"
	"outline collections archive abc123"
	"outline collections restore abc123"
	"outline collections add-user abc123"
	"outline documents create"
	"outline documents update abc123"
	"outline documents delete abc123"
	"outline documents move abc123"
	"outline documents archive abc123"
	"outline documents restore abc123"
	"outline documents add-user abc123"
	"outline documents remove-user abc123"
	"outline comments create"
	"outline comments delete abc123"
	"outline users update abc123"
	"outline users delete abc123"
	"outline groups delete abc123"
	"outline groups add-user abc123"
	"outline shares create abc123"
	"outline pins create abc123"
	"outline stars create abc123"
	"outline views create abc123"
	"outline suggestions create"
	"outline searches create"
	"outline reactions create abc123"
	"outline"
	"outline documents"
	"outline unknown list"
	"outline --help extra"
	"sources delete abc123"
	"sources"
	"document update abc123"
	"document"
	"--version extra"
	"-o sources list"
	"outline documents create --title list"
	"outline --query documents list"
	"outline documents --title list create"
	"--output=json sources list"
	"--debug sources list"
	"-x sources list"
	"-o"
	"-- sources list"
)
reset_fixture
for entry in "${denied[@]}"; do
	read -r -a words <<<"$entry"
	expect_refused "denied: $entry" 126 "${words[@]}"
done
reset_fixture
expect_refused 'denied: no command at all' 126

# 3. The wrapper sets the catalog, env-file, and profile itself, so a caller cannot name them in any position or form.
injected=(
	"--catalog /tmp/evil.yml sources list"
	"--catalog=/tmp/evil.yml sources list"
	"--env-file /tmp/evil.env sources list"
	"--env-file=/tmp/evil.env sources list"
	"-catalog /tmp/evil.yml sources list"
	"--connectors-dir /tmp/evil sources list"
	"--profile work sources list"
	"sources list --profile work"
	"outline documents list --catalog /tmp/evil.yml"
	"-o json --CATALOG=/tmp/evil.yml sources list"
)
for entry in "${injected[@]}"; do
	read -r -a words <<<"$entry"
	expect_refused "injected: $entry" 126 "${words[@]}"
done

# A refusal names the rule, never the caller's arguments, so a secret typed into one stays out of the terminal.
reset_fixture
run outline documents create --title SECRET-MARKER-VALUE
[[ $status == 126 ]] || fail "a denied command with a marker: exit $status, expected 126"
if grep -Fq SECRET-MARKER-VALUE "$output"; then
	fail 'a refusal echoed the caller argument'
fi

# 4. The CLI receives only its allowlist. Seam variables, loader variables, PATH, and OUTLINE_URL never reach it, and the
# names it does need do. The fake sees the environment the wrapper gives the CLI, so it is the witness.
reset_fixture
run_env+=(RETRIEVER_CATALOG=/tmp/evil.yml RETRIEVER_ENV_FILE=/tmp/evil.env RETRIEVER_PROFILE=work RETRIEVER_CONNECTORS_DIR=/tmp/evil)
run_env+=(RETRIEVER_OUTLINE_TEST_BASE_URL=https://loopback.example.test:9 RETRIEVER_OUTLINE_TEST_CA_FILE=/tmp/evil.pem)
run_env+=(RETRIEVER_OUTLINE_TEST_TIMEOUT=1 RETRIEVER_JIRA_TEST_BASE_URL=https://loopback.example.test:9)
run_env+=(LD_PRELOAD=/tmp/evil.so LD_LIBRARY_PATH=/tmp/evil DYLD_INSERT_LIBRARIES=/tmp/evil.dylib DYLD_LIBRARY_PATH=/tmp/evil)
expect_runs 'seams, loader variables, and the endpoint are dropped before the CLI starts' sources list
assert_child_env_clean 'the seam case'

reset_fixture
run_env+=(OUTLINE_API_KEY=example-not-a-key LANG=C.UTF-8 TERM=dumb NO_COLOR=1 XDG_CONFIG_HOME="$work/xdg-config")
expect_runs 'the allowlisted names reach the executable' sources list
grep -Fqx 'OUTLINE_API_KEY=example-not-a-key' "$record.env" || fail 'OUTLINE_API_KEY did not reach the executable'
grep -Fqx 'NO_COLOR=1' "$record.env" || fail 'NO_COLOR did not reach the executable'
grep -Fqx 'TERM=dumb' "$record.env" || fail 'TERM did not reach the executable'
assert_child_env_clean 'the allowlist case'

# 5. The catalog is generated from OUTLINE_URL: process environment first, then the one OUTLINE_URL line of the env file.
reset_fixture
expect_runs 'the process environment supplies the endpoint' sources list
expect_catalog 'the process environment supplies the endpoint' "$example_url"

reset_fixture
run_env=("OUTLINE_URL=$example_url/")
expect_runs 'a trailing slash is dropped from the endpoint' sources list
expect_catalog 'a trailing slash is dropped from the endpoint' "$example_url"

reset_fixture
run_env=()
printf 'OUTLINE_URL=https://file.example.test/\nOUTLINE_API_KEY=example-not-a-key\n' >"$fixture/.env.local"
expect_runs 'the env file supplies the endpoint when the environment does not' sources list
expect_catalog 'the env file supplies the endpoint when the environment does not' 'https://file.example.test'

reset_fixture
run_env=("OUTLINE_URL=$example_url")
printf 'OUTLINE_URL=https://file.example.test\n' >"$fixture/.env.local"
expect_runs 'the process environment wins over the env file' sources list
expect_catalog 'the process environment wins over the env file' "$example_url"

reset_fixture
run_env=()
expect_refused 'no OUTLINE_URL anywhere is refused before anything runs' 125 sources list
grep -Fq OUTLINE_URL "$output" || fail 'the refusal does not name OUTLINE_URL'

bad_url 'an http URL' 'http://SECRET-MARKER.example.test'
bad_url 'a port' 'https://SECRET-MARKER.example.test:8443'
bad_url 'a user part' 'https://user@SECRET-MARKER.example.test'
bad_url 'a path' 'https://SECRET-MARKER.example.test/api'
bad_url 'a query' 'https://SECRET-MARKER.example.test?x=1'
bad_url 'an empty host' 'https://'
bad_url 'a leading hyphen in the host' 'https://-SECRET-MARKER.example.test'
bad_url 'a double slash' 'https://SECRET-MARKER.example.test//'
bad_url 'a leading space' ' https://SECRET-MARKER.example.test'

# The catalog path is removed after a failing CLI, and the CLI's own status passes through unchanged.
reset_fixture
fake_exit 7
run sources list
[[ $status == 7 ]] || fail "the CLI's status 7 became $status"
if [[ -f $record.path ]]; then
	leftover=$(cat -- "$record.path")
	[[ ! -e $leftover ]] || fail 'a failing CLI left its catalog behind'
fi

# 6. Commands that need no catalog run without OUTLINE_URL.
reset_fixture
run_env=()
expect_bare 'version needs no catalog and no URL' --version

# 7. Install once; verify the cached executable against the pinned binary digest on every run; refuse a cache that does
# not match, whatever record sits beside it.
reset_fixture
expect_runs 'a first run installs the pinned archive and runs it' sources list
os_part=${host%-*}
arch_part=${host#*-}
expected_url="https://github.com/wahidyankf/super-agent/releases/download/v0.3.0/retriever_v0.3.0_${os_part}_${arch_part}.tar.gz"
got_url=$(head -n 1 -- "$curl_record" 2>/dev/null || true)
[[ $got_url == "$expected_url" ]] || fail "the first run asked for [$got_url], expected the asset for $host"
[[ $(wc -l <"$curl_record" | tr -d ' ') == 1 ]] || fail 'the first run downloaded more than once'
if grep -Eq '^(RETRIEVER_|LD_|DYLD_|OUTLINE_)' "$curl_record.env"; then
	fail 'the curl stand-in ran with a seam, loader, or endpoint variable'
fi
expect_runs 'a cached install runs without a download' sources list
[[ $(wc -l <"$curl_record" | tr -d ' ') == 1 ]] || fail 'a cached install downloaded again'
binary=$(find "$cache" -type f -name retriever | head -n 1)
if [[ -z $binary ]]; then
	fail 'no cached executable was installed'
	printf 'retriever wrapper test: %s failure(s)\n' "$failures" >&2
	exit 1
fi

# The cached executable is trusted only by its bytes. Changed bytes are refused, and so is a record that matches them.
cp -- "$work/fake-tampered" "$binary"
expect_refused 'a cached executable with changed bytes is refused' 125 sources list
grep -Fq 'pinned binary digest' "$output" || fail 'the changed-bytes refusal does not name the binary digest'
printf '%s\n' "$(digest_of "$work/fake-tampered")" >"$(dirname -- "$binary")/.retriever.sha256"
expect_refused 'a coordinated record does not make changed bytes trusted' 125 sources list
[[ $(wc -l <"$curl_record" | tr -d ' ') == 1 ]] || fail 'a refused cache triggered a download'

# A changed binary digest in the pin never reuses the old cache: the new pin looks in a new place, fetches the archive,
# and refuses its executable.
reset_fixture
expect_runs 'a pin change starts from an installed cache' sources list
pin_with "binary-$host" "$(digest_of "$work/fake-tampered")" >"$fixture/retriever.lock"
expect_refused 'a changed binary digest in the pin is not satisfied by the old cache' 125 sources list
grep -Fq 'pinned executable' "$output" || fail 'the changed pin refusal does not name the pinned executable'
[[ $(wc -l <"$curl_record" | tr -d ' ') == 2 ]] || fail 'a changed binary digest did not fetch the archive again'

# 8. Integrity: the archive digest is checked before extraction, the archive holds exactly one entry, a truncated download
# leaves nothing behind, and an archive for another platform is refused by its digest.
reset_fixture
use_serve "$work/tampered.tar.gz"
expect_refused 'a tampered archive is refused before extraction' 125 sources list
grep -Fq 'pinned digest' "$output" || fail 'the tampered archive refusal does not name the digest'
[[ -z "$(find "$cache" -mindepth 1)" ]] || fail 'a tampered archive left something in the cache'

reset_fixture
head -c 200 "$work/$host.tar.gz" >"$work/truncated.tar.gz"
use_serve "$work/truncated.tar.gz"
expect_refused 'a truncated download is refused before extraction' 125 sources list
grep -Fq 'pinned digest' "$output" || fail 'the truncated download refusal does not name the digest'
[[ -z "$(find "$cache" -mindepth 1)" ]] || fail 'a truncated download left something in the cache'
[[ -z "$(find "$work/tmp" -mindepth 1)" ]] || fail 'a truncated download left a staging directory behind'

reset_fixture
pin_with "$host" "$(digest_of "$work/extra.tar.gz")" >"$fixture/retriever.lock"
use_serve "$work/extra.tar.gz"
expect_refused 'an archive with a second entry is refused before extraction' 125 sources list
[[ -z "$(find "$cache" -mindepth 1)" ]] || fail 'an archive with a second entry left something in the cache'

reset_fixture
use_serve "$work/$other.tar.gz"
expect_refused 'an archive for another platform is refused by its digest' 125 sources list
[[ -z "$(find "$cache" -mindepth 1)" ]] || fail 'an archive for another platform left something in the cache'

reset_fixture
run_env+=("RETRIEVER_TEST_TOOL_PATH=$freebsd:$shims:/usr/bin:/bin")
expect_refused 'an unsupported operating system is refused' 125 sources list
[[ ! -f $curl_record ]] || fail 'an unsupported platform still downloaded'

# 8a. The identity the pin names must be the one the executable reports, on install and for a cached executable. A
# mismatch is refused with the wrapper's own line, and the executable is only asked its identity, never run as a
# command.
reset_fixture
pin_text v0.3.1 >"$fixture/retriever.lock"
expect_identity_refused 'an archive that reports another identity is refused on install' sources list
[[ -z "$(find "$cache" -type f)" ]] || fail 'an identity mismatch on install left an executable in the cache'

reset_fixture
pin_text v0.3.1 >"$fixture/retriever.lock"
cached_dir="$cache/v0.3.1/$host/$(digest_of "$work/fake-$host")"
mkdir -p -- "$cached_dir"
chmod 0700 -- "$cache/v0.3.1" "$cache/v0.3.1/$host" "$cached_dir"
cp -- "$work/fake-$host" "$cached_dir/retriever"
chmod 0755 -- "$cached_dir/retriever"
expect_identity_refused 'a cached executable that reports another identity is refused' sources list
[[ ! -f $curl_record ]] || fail 'a cached identity mismatch downloaded the archive'

# 8b. A failed fetch is refused with 125. The wrapper has no fallback: a retriever on the PATH never runs in its place.
reset_fixture
write_fake "$shims/retriever"
chmod 0755 -- "$shims/retriever"
use_serve "$work/absent.tar.gz"
expect_refused 'a failed fetch is refused, and no unpinned retriever on the PATH runs' 125 sources list
grep -Fq 'could not be fetched' "$output" || fail 'the failed fetch has no refusal naming the fetch'
rm -f -- "$shims/retriever"
[[ -z "$(find "$cache" -type f)" ]] || fail 'a failed fetch left an executable in the cache'

# 9. The pin: missing, malformed, duplicated, or incomplete pins are refused before anything runs. The four platforms
# carry four distinct archive digests and four distinct executable digests, so a swapped mapping cannot pass.
reset_fixture
rm -f -- "$fixture/retriever.lock"
expect_refused 'a missing pin' 125 sources list

distinct=$(pin_text v0.3.0 | awk -F= '/^(darwin|linux)-/ { print $2 }' | sort -u | wc -l | tr -d ' ')
[[ $distinct == 4 ]] || fail "the fixture pin gives $distinct distinct archive digests for four platforms"
distinct=$(pin_text v0.3.0 | awk -F= '/^binary-/ { print $2 }' | sort -u | wc -l | tr -d ' ')
[[ $distinct == 4 ]] || fail "the fixture pin gives $distinct distinct executable digests for four platforms"

upper=$(printf '%s' "$good" | tr 'a-f' 'A-F')
malformed 'an invalid stable version' "$(pin_text 0.3.0)"
malformed 'a release candidate version' "$(pin_text v0.3.0-rc1)"
malformed 'a short digest' "$(pin_with linux-arm64 "${good:0:63}")"
malformed 'an uppercase digest' "$(pin_with linux-arm64 "$upper")"
malformed 'an uppercase executable digest' "$(pin_with binary-linux-arm64 "$upper")"
malformed 'a duplicate version' "$(
	pin_text v0.3.0
	printf 'version=v0.3.0\n'
)"
malformed 'a duplicate platform digest' "$(
	pin_text v0.3.0
	printf 'linux-arm64=%s\n' "$good"
)"
malformed 'a duplicate executable digest' "$(
	pin_text v0.3.0
	printf 'binary-linux-arm64=%s\n' "$good"
)"
malformed 'a missing platform digest' "$(pin_text v0.3.0 linux-arm64)"
malformed 'a missing executable digest' "$(pin_text v0.3.0 binary-linux-arm64)"
malformed 'an unknown key' "$(
	pin_text v0.3.0
	printf 'extra=1\n'
)"
malformed 'spaces around the equals sign' "$(pin_text v0.3.0 | sed 's/^version=/version = /')"
malformed 'a line that is not key=value' "$(
	pin_text v0.3.0
	printf 'garbage\n'
)"

# 10. The committed pin is the one the wrapper uses. A cached executable that is not the committed binary is refused.
reset_fixture
wrapper_dir="$work/real"
rm -rf -- "$wrapper_dir"
mkdir -p -- "$wrapper_dir"
cp -- "$repo/retriever" "$repo/retriever.lock" "$wrapper_dir/"
chmod 0755 "$wrapper_dir/retriever"
committed_version=$(sed -n 's/^version=//p' "$repo/retriever.lock")
committed_binary=$(sed -n "s/^binary-$host=//p" "$repo/retriever.lock")
[[ $committed_binary =~ ^[0-9a-f]{64}$ ]] || fail 'the committed pin holds no executable digest for this platform'
mkdir -p -- "$cache/$committed_version/$host/$committed_binary"
chmod 0700 -- "$cache/$committed_version" "$cache/$committed_version/$host" \
	"$cache/$committed_version/$host/$committed_binary"
cp -- "$work/fake-$host" "$cache/$committed_version/$host/$committed_binary/retriever"
chmod 0755 "$cache/$committed_version/$host/$committed_binary/retriever"
expect_refused 'the committed pin refuses a cached executable that is not its binary' 125 sources list
grep -Fq 'pinned binary digest' "$output" || fail 'the committed pin did not reach the binary digest check'
[[ ! -f $curl_record ]] || fail 'the committed pin downloaded although a cached executable was present'
wrapper_dir="$fixture"

# 11. Concurrent first installs: three runs against an empty cache each verify the executable, and each runs it.
reset_fixture
pids=()
for i in 1 2 3; do
	(
		output="$work/concurrent-$i.out"
		run sources list
		printf '%s\n' "$status" >"$work/concurrent-$i.status"
	) &
	pids+=("$!")
done
for pid in "${pids[@]}"; do
	wait "$pid" || true
done
for i in 1 2 3; do
	got=$(cat -- "$work/concurrent-$i.status" 2>/dev/null || printf missing)
	[[ $got == 0 ]] || fail "concurrent run $i exited $got, expected 0: $(head -n 3 -- "$work/concurrent-$i.out" 2>/dev/null)"
done
[[ $(find "$cache" -type f -name retriever | wc -l | tr -d ' ') == 1 ]] || fail 'concurrent installs left more than one executable'
binary=$(find "$cache" -type f -name retriever | head -n 1)
[[ $(digest_of "$binary") == "$(digest_of "$work/fake-$host")" ]] || fail 'the concurrently installed executable is not the pinned one'
[[ -z "$(find "$work/tmp" -mindepth 1)" ]] || fail 'concurrent installs left a staging directory behind'

# 12. An unexpected failure inside the wrapper exits 125 with a named [retriever] line, not the failing command's status.
reset_fixture
rm -rf -- "$work/tmp"
expect_refused 'an unexpected internal failure exits 125 with a wrapper line' 125 sources list
grep -Fq 'internal failure' "$output" || fail 'the internal failure has no [retriever] line'
mkdir -p -- "$work/tmp"

# 13. Without HOME or XDG_CACHE_HOME there is no cache to choose, so the wrapper refuses with its own 125 line before it
# installs or runs anything. With only XDG_CACHE_HOME set, the cache is found there.
# Bash refills an unset HOME from the password database, so the test sets HOME empty: the case a wrapper can see.
run_without_home() {
	status=0
	(cd -- "$work/elsewhere" && env -i PATH=/usr/bin:/bin HOME= TMPDIR="$work/tmp" \
		RETRIEVER_TEST_TOOL_PATH="$shims:/usr/bin:/bin" ${run_env[@]+"${run_env[@]}"} \
		"$wrapper_dir/retriever" "$@") >"$output" 2>&1 || status=$?
}
reset_fixture
clear_record
run_without_home sources list
[[ $status == 125 ]] || fail "no HOME or XDG_CACHE_HOME: exit $status, expected 125"
if ! grep -Fq '[retriever] set HOME or XDG_CACHE_HOME' "$output"; then
	fail 'no HOME or XDG_CACHE_HOME: the refusal is not the named 125 line'
fi
[[ ! -e $record ]] || fail 'no HOME or XDG_CACHE_HOME: the executable ran'
reset_fixture
run_env+=("XDG_CACHE_HOME=$work/xdg-cache")
run_without_home --version
[[ $status == 0 ]] || fail "XDG_CACHE_HOME alone: exit $status: $(head -n 3 -- "$output")"
xdg_binary="$work/xdg-cache/ose-retriever/v0.3.0/$host/$(digest_of "$work/fake-$host")/retriever"
[[ -x $xdg_binary ]] || fail 'XDG_CACHE_HOME alone: the install did not land under it'

# 14. Loader and seam variables, and exported functions, do not reach the tools the wrapper runs. The stand-in uname
# records its environment on every call, and an exported function named like a command the wrapper runs is not run.
real_uname=$(command -v uname)
cat >"$shims/uname" <<EOF
#!/usr/bin/env bash
printf -- '--call--\n' >>"$work/uname.env"
env >>"$work/uname.env"
exec "$real_uname" "\$@"
EOF
chmod 0755 "$shims/uname"
reset_fixture
rm -f -- "$work/uname.env"
run_env+=(LD_PRELOAD=/tmp/evil.so DYLD_INSERT_LIBRARIES=/tmp/evil.dylib RETRIEVER_LEAK=1)
expect_runs 'loader and seam variables do not reach the platform check' sources list
if [[ ! -f $work/uname.env ]]; then
	fail 'the platform check never ran through the stand-in uname'
elif grep -Evq '^(PATH|PWD|SHLVL|_)=|^--call--$' -- "$work/uname.env"; then
	fail 'the platform check received a variable other than PATH'
fi
reset_fixture
run_env+=("BASH_FUNC_uname%%=() { printf 'hijacked\n'; }" "BASH_FUNC_awk%%=() { printf 'hijacked\n'; }")
run_env+=("uname=() { printf 'hijacked\n'; }" "awk=() { printf 'hijacked\n'; }")
expect_runs 'an exported function named like a command is not run' sources list

# 15. The cache directories the wrapper creates are private to their owner, and a second run finds them and runs.
reset_fixture
run_env+=("RETRIEVER_INSTALL_CACHE=$work/fresh/nested/cache")
expect_bare 'the first install creates the cache' --version
expect_bare 'a second run finds the cache it made' --version
if [[ -n $(find "$work/fresh" -type d ! -perm 700) ]]; then
	fail 'a cache directory the wrapper created is not private (mode 0700)'
fi

# 15a. A cache directory from the cache root down to the install directory must be a real directory, owned by the
# current user, and not writable by group or others. The check runs on every run, before any download.
reset_fixture
chmod 0777 -- "$cache"
expect_refused 'a pre-existing cache directory with mode 0777 is refused' 125 sources list
grep -Fq 'cache directory' "$output" || fail 'the 0777 cache refusal does not name the cache directory'
[[ ! -f $curl_record ]] || fail 'a 0777 cache directory was refused only after a download'

reset_fixture
chmod 0775 -- "$cache"
expect_refused 'a pre-existing group-writable cache directory is refused' 125 sources list

reset_fixture
mkdir -p -- "$cache/v0.3.0/$host"
chmod 0700 -- "$cache/v0.3.0"
chmod 0777 -- "$cache/v0.3.0/$host"
expect_refused 'a writable install directory is refused' 125 sources list

symtarget="$work/symtarget"
rm -rf -- "$symtarget"
mkdir -p -- "$symtarget"
chmod 0700 -- "$symtarget"
reset_fixture
mkdir -p -- "$cache/v0.3.0/$host"
chmod 0700 -- "$cache/v0.3.0" "$cache/v0.3.0/$host"
ln -s -- "$symtarget" "$cache/v0.3.0/$host/$(digest_of "$work/fake-$host")"
expect_refused 'a symlinked install directory is refused' 125 sources list
[[ ! -f $curl_record ]] || fail 'a symlinked install directory was refused only after a download'
[[ -z "$(find "$symtarget" -mindepth 1)" ]] || fail 'a symlinked install directory wrote into its target'

reset_fixture
rm -rf -- "$cache"
ln -s -- "$symtarget" "$cache"
expect_refused 'a symlinked cache directory is refused' 125 sources list

reset_fixture
expect_runs 'a private pre-existing cache directory is accepted' sources list

# Tracing inherited through SHELLOPTS must not print the key. The sentinel is built at run time.
reset_fixture
sentinel=$(printf 'trace-%s-%s' 'sentinel' 'value')
run_env+=(SHELLOPTS=xtrace "OUTLINE_API_KEY=$sentinel")
expect_runs 'an inherited xtrace still runs' sources list
if grep -Fq -- "$sentinel" "$output"; then
	fail 'an inherited xtrace printed the key'
fi

# 16. Modes. Default mode gives the CLI its read-only flag, and admits the read allowlist and describe. Under a global
# --dry-run it also admits the outline write shapes, except the ones that write a local file. --allow-write, as the first
# argument only, admits every outline command, sets no read-only flag, and admits --values. Every mode refuses serve,
# mcp, connector, and anything unknown.

# expect_forwarded NAME FORWARDED ARG...: the wrapper runs with ARG..., and the executable receives the catalog and
# env-file paths followed by FORWARDED, the caller's argument list with the wrapper's own argument removed. FORWARDED is
# split on spaces, so no case here carries an argument with a space in it.
expect_forwarded() {
	local name=$1 forwarded=$2
	local -a words=()
	shift 2
	read -r -a words <<<"$forwarded"
	expect_exec "$name" "$(argv_line --catalog '<catalog>' --env-file "$wrapper_dir/.env.local" "${words[@]}")" "$@"
}

# expect_read_only_flag NAME: the CLI received RETRIEVER_READ_ONLY=1, and no other value of it.
expect_read_only_flag() {
	if ! grep -Fqx 'RETRIEVER_READ_ONLY=1' "$record.env" || [[ $(grep -c '^RETRIEVER_READ_ONLY=' "$record.env") != 1 ]]; then
		fail "$1: the CLI did not receive exactly RETRIEVER_READ_ONLY=1"
	fi
}

# expect_no_read_only_flag NAME: the CLI received no RETRIEVER_READ_ONLY at all.
expect_no_read_only_flag() {
	if grep -q '^RETRIEVER_READ_ONLY=' "$record.env"; then
		fail "$1: the CLI received RETRIEVER_READ_ONLY"
	fi
}

# 16a. Default mode: the CLI is told it is read-only, and no value the caller sets can change that.
reset_fixture
expect_forwarded 'default mode runs the CLI read-only' 'sources list' sources list
expect_read_only_flag 'default mode'
for value in 0 '' false 1; do
	reset_fixture
	run_env+=("RETRIEVER_READ_ONLY=$value")
	expect_forwarded "a caller RETRIEVER_READ_ONLY=[$value] cannot weaken default mode" 'sources list' sources list
	expect_read_only_flag "a caller RETRIEVER_READ_ONLY=[$value]"
done

# 16b. describe needs no source, so it runs with no OUTLINE_URL and writes no catalog.
reset_fixture
run_env=()
expect_bare 'describe needs no source and no URL' describe
expect_bare 'describe as JSON needs no source' -o json describe
expect_exec 'describe in write mode needs no source' "$(argv_line describe)" --allow-write describe
[[ ! -e $record.catalog ]] || fail 'describe in write mode wrote a catalog'

# 16c. Default mode refuses the write shapes, --values, and the local-file commands, before the CLI starts.
default_refused=(
	'outline documents create --title Example'
	'outline attachments upload ./file.txt --document-id abc123'
	'outline export abc123 --out ./out'
	'outline attachments get abc123 --out ./out'
	'outline documents delete abc123 --confirm abc123'
	'outline documents create --title Example --dry-run'
	'--dry-run outline export abc123 --out ./out'
	'-o json --dry-run outline export abc123 --out ./out'
	'--dry-run outline attachments get abc123 --out ./out'
	'--dry-run sources delete abc123'
	'--dry-run document update abc123'
	'--values values.yml sources list'
	'--values=values.yml sources list'
	'sources list --values values.yml'
	'outline documents list --values values.yml'
	'-o json --values values.yml outline documents list'
	'--values values.yml outline documents create --title Example'
	'--dry-run --values values.yml outline documents create --title Example'
	'--dry-run outline attachments -o json get abc123 --out ./out'
	'--dry-run outline attachments --output json get abc123 --out ./out'
	'--dry-run outline export -o json abc123 --out ./out'
	'--dry-run outline export --output json abc123 --out ./out'
)
reset_fixture
for entry in "${default_refused[@]}"; do
	read -r -a words <<<"$entry"
	expect_refused "default mode refuses: $entry" 126 "${words[@]}"
done

# 16d. Refused in every mode, with each prefix: serve, mcp, connector, unknown and non-outline commands, a bare outline
# command, wrapper-owned flags, and --allow-write anywhere but first.
never_allowed=(
	serve
	mcp
	'connector list'
	'kiwi list'
	'unknown list'
	'teams delete abc123'
	'api-keys list'
	'sources delete abc123'
	'document update abc123'
	outline
	'outline documents'
	'outline --help extra'
	'outline documents create --catalog /tmp/evil.yml'
	'outline documents create --env-file /tmp/evil.env'
	'sources list --allow-write'
	'outline documents create --allow-write'
	'-o json --allow-write outline documents list'
	'--dry-run --allow-write outline documents create --title Example'
	'--allow-write'
	'--allow-write --allow-write sources list'
)
reset_fixture
for prefix in '' '--dry-run ' '--allow-write ' '--allow-write --dry-run '; do
	for entry in "${never_allowed[@]}"; do
		read -r -a words <<<"$prefix$entry"
		expect_refused "refused with prefix [$prefix]: $entry" 126 "${words[@]}"
	done
done

# 16f. Default mode with a global --dry-run admits the outline write shapes. The CLI runs read-only, so a real send is
# still refused by the CLI, and a dry run sends nothing.
dry_admitted=(
	'--dry-run outline documents create --title Example'
	'-o json --dry-run outline documents create --title Example'
	'--dry-run outline documents delete abc123 --confirm abc123'
	'--dry-run outline attachments upload ./file.txt --document-id abc123'
	'--dry-run outline collections update abc123 --name Example'
	'--dry-run outline documents list'
	'--dry-run sources list'
	'--dry-run outline attachments -o json upload ./file.txt --document-id abc123'
)
for entry in "${dry_admitted[@]}"; do
	reset_fixture
	read -r -a words <<<"$entry"
	expect_forwarded "dry run admits: $entry" "$entry" "${words[@]}"
	expect_read_only_flag "dry run: $entry"
done

# 16g. Write mode: --allow-write, as the first argument, admits every outline command. The wrapper consumes it, sets no
# read-only flag, and forwards nothing of its own.
write_allowed=(
	'outline documents create --title Example'
	'outline documents delete abc123 --confirm abc123'
	'outline attachments upload ./file.txt --document-id abc123'
	'outline attachments get abc123 --out ./out'
	'outline export abc123 --out ./out'
	'outline collections update abc123 --name Example'
	'-o json outline documents list'
	'--dry-run outline attachments get abc123 --out ./out'
	'--values values.yml outline documents create --title Example'
	'outline documents create --title Example --values values.yml'
	'outline documents --help'
)
for entry in "${write_allowed[@]}"; do
	reset_fixture
	read -r -a words <<<"$entry"
	expect_forwarded "write mode admits: $entry" "$entry" --allow-write "${words[@]}"
	expect_no_read_only_flag "write mode: $entry"
done

# 16h. Write mode drops a read-only flag the caller sets, because the wrapper never forwards one in that mode.
reset_fixture
run_env+=(RETRIEVER_READ_ONLY=1)
expect_forwarded 'write mode drops a caller RETRIEVER_READ_ONLY=1' 'outline documents create --title Example' --allow-write outline documents create --title Example
expect_no_read_only_flag 'write mode with a caller RETRIEVER_READ_ONLY=1'

# 17. The committed text names no real host and no key. The guard covers the wrapper, its lock, this test, and the
# README's retriever section. It refuses the product and Outline names (case-insensitive, with - or _ allowed between words), any https host
# not on the allowlist (whatever the case of the scheme), a bare host under a common top-level domain, IPv6 literal URLs,
# IPv4 literals, key prefixes, and long tokens of 32 or more characters that are not a pinned digest: mixed letters and
# digits, pure letters, or the same joined by - or _. Hyphenated words with no digit are prose, and are not flagged. The
# name patterns are bracketed, so this file does not match its own guard.

# allowed_host HOST: whether HOST may appear as a host in committed text. Host names are not case-sensitive.
allowed_host() {
	local host
	host=$(printf '%s' "$1" | tr 'A-Z' 'a-z')
	case "$host" in
	example.test | *.example.test | github.com | raw.githubusercontent.com | wahidyankf.github.io) return 0 ;;
	esac
	return 1
}

# committed_findings FILE...: prints one line per finding, naming the file and line, never the matched text.
committed_findings() {
	local file name match line host token pattern
	local bare_pattern='[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.(com|net|org|io|dev|app|ai|co|cloud)([^A-Za-z0-9-]|$)'
	for file in "$@"; do
		name=$(basename -- "$file")
		for pattern in 'get[o]utline' '(^|[^A-Za-z])ose[-_]?[p]latform'; do
			if grep -Eqi -- "$pattern" "$file"; then
				printf '%s: names the Outline or product domain\n' "$name"
			fi
		done
		while IFS= read -r match; do
			[[ -n $match ]] || continue
			line=${match%%:*}
			host=${match#*:}
			host=${host#*://}
			host=${host#*@}
			host=${host%%:*}
			allowed_host "$host" || printf '%s line %s: https host is not on the allowlist\n' "$name" "$line"
		done < <(grep -Enoi 'https?://[A-Za-z0-9._@:-]+' "$file" || true)
		while IFS= read -r match; do
			[[ -n $match ]] || continue
			printf '%s line %s: IPv6 literal URL\n' "$name" "${match%%:*}"
		done < <(grep -Eni 'https?://\[[0-9A-Fa-f]*:[0-9A-Fa-f:.]*\]' "$file" || true)
		while IFS= read -r match; do
			[[ -n $match ]] || continue
			line=${match%%:*}
			host=${match#*:}
			case "$host" in
			*[!A-Za-z0-9-]) host=${host%?} ;;
			esac
			allowed_host "$host" || printf '%s line %s: bare host under a common top-level domain\n' "$name" "$line"
		done < <(grep -Enoi "$bare_pattern" "$file" || true)
		while IFS= read -r match; do
			[[ -n $match ]] || continue
			printf '%s line %s: IPv4 literal\n' "$name" "${match%%:*}"
		done < <(grep -Eno '([0-9]{1,3}[.]){3}[0-9]{1,3}' "$file" || true)
		while IFS= read -r match; do
			[[ -n $match ]] || continue
			printf '%s line %s: key-shaped prefix\n' "$name" "${match%%:*}"
		done < <(grep -Eno '(^|[^A-Za-z0-9_])(ol[_]api[_]|ghp[_]|gho[_]|ghs[_]|github[_]pat[_]|sk[-][A-Za-z0-9]|sk[_]live[_]|xox[abprs][-]|AKIA[0-9A-Z]{16})' "$file" || true)
		while IFS= read -r match; do
			[[ -n $match ]] || continue
			token=${match#*:}
			grep -Fq -- "$token" "$repo/retriever.lock" && continue
			if [[ $token =~ [0-9] && $token =~ [A-Za-z] ]]; then
				printf '%s line %s: long mixed token\n' "$name" "${match%%:*}"
			elif [[ $token =~ ^[A-Za-z]+$ ]]; then
				printf '%s line %s: long letter token\n' "$name" "${match%%:*}"
			fi
		done < <(grep -Eno '[A-Za-z0-9]{32,}' "$file" || true)
		while IFS= read -r match; do
			[[ -n $match ]] || continue
			token=${match#*:}
			[[ ${#token} -ge 32 ]] || continue
			[[ $token =~ [0-9] && $token =~ [A-Za-z] ]] || continue
			grep -Fq -- "$token" "$repo/retriever.lock" && continue
			printf '%s line %s: long separated token\n' "$name" "${match%%:*}"
		done < <(grep -Eno '[A-Za-z0-9]+([-_][A-Za-z0-9]+)+' "$file" || true)
	done
}

# The guard must catch what it claims to. The fixture is built at run time, so no finding text sits in this file.
leak="$work/leak.txt"
{
	printf 'see https://%s/x\n' 'ghost-7.internal.test'
	printf 'addr %s%s\n' "10.20.30" ".40"
	printf 'key %s%s\n' 'ol' '_api_Qx7mP2vL9nR4tY6u'
	printf 'token %s%s\n' 'Qx7mP2vL9nR4tY6uI8oA' '1sD3fG5hJ0kLz9'
	printf 'app %s%s\n' 'get' 'outline.example.test'
} >"$leak"
leak_findings=$(committed_findings "$leak")
for kind in 'https host' 'IPv4' 'key-shaped' 'long mixed' 'product domain'; do
	printf '%s\n' "$leak_findings" | grep -Fq "$kind" || fail "the guard did not flag a fixture with a $kind"
done

# Each class the guard covers is flagged on its own, and legitimate example hosts are not. Each fixture is built at
# run time.
# expect_finding KIND TEXT: a file holding TEXT must produce a finding of KIND.
expect_finding() {
	local probe="$work/probe.txt" found
	printf '%s\n' "$2" >"$probe"
	found=$(committed_findings "$probe" || true)
	case $found in
	*"$1"*) ;;
	*) fail "the guard did not flag a fixture with a $1" ;;
	esac
}
# expect_clean TEXT: a file holding TEXT must produce no finding.
expect_clean() {
	local probe="$work/probe.txt" found
	printf '%s\n' "$1" >"$probe"
	found=$(committed_findings "$probe" || true)
	[[ -z $found ]] || fail "the guard flagged text that should pass: $found"
}
expect_finding 'https host' "$(printf 'see HTTPS://%s/x' 'ghost-7.internal.test')"
expect_finding 'bare host' "$(printf 'mail ops %s.%s' 'ghost-7' 'com')"
expect_finding 'IPv6 literal' "$(printf 'see https://%s/x' '[2001:db8::1]')"
expect_finding 'product domain' "$(printf 'app %s%s' 'ose_' 'platform')"
expect_finding 'long letter token' "$(printf 'word %s%s' 'Abcdefghijklmnopqrst' 'uvwxyzABCDEFGHIJ')"
expect_finding 'long separated token' "$(printf 'token %s-%s-%s' 'Qx7mP2vL9nR4' 'tY6uI8oA' '1sD3fG5hJ0kLz9')"
expect_finding 'long separated token' "$(printf 'token %s_%s' 'Qx7mP2vL9nR4' 'tY6uI8oA1sD3fG5hJ0kL')"
expect_clean "$(printf 'see https://%s/x' 'outline.example.test')"
expect_clean "$(printf 'see HTTPS://%s/x' 'Outline.Example.Test')"
expect_clean "$(printf 'host %s' 'github.com')"
expect_clean "$(printf 'see https://%s/wahidyankf/ose' 'github.com')"
expect_clean "$(printf 'swe-%s-%s' 'developer' 'apply-findings-are-listed-here')"
expect_clean "$(printf 'call %s%s' 'choose' '_platform')"
expect_clean "$(printf 'site %s.%s%s' 'wahidyankf' 'github' '.io')"
expect_finding 'bare host' "$(printf 'site %s.%s%s' 'owner' 'github' '.io')"

# The host guard must still pass the mode wording the wrapper and README now carry.
expect_clean "$(printf 'write mode: %s' '--allow-write as the first argument, then the outline command')"
expect_clean "$(printf 'default mode sets %s' 'RETRIEVER_READ_ONLY=1 for the CLI')"

# The root README of this repository covers far more than the wrapper, so only its retriever section is judged.
readme_section="$work/readme-retriever-section.md"
awk '/^## Pinned retriever/ { keep = 1; next } /^## / { keep = 0 } keep' "$repo/README.md" >"$readme_section"
[[ -s $readme_section ]] || fail 'the README has no retriever section'
committed=("$repo/retriever" "$repo/retriever.lock" "$readme_section" "$self")
findings=$(committed_findings "${committed[@]}")
[[ -z $findings ]] || fail "committed text: $findings"
[[ ! -e $repo/sources.yml ]] || fail 'a sources.yml is committed at the repository root'

if ((failures > 0)); then
	printf 'retriever wrapper test: %s failure(s)\n' "$failures" >&2
	exit 1
fi
printf 'retriever wrapper test: all cases pass\n'
