# LineWhen

**A crash log without a build number. Which version ran?**

LineWhen reads line numbers, file paths, function names, calls and printed source from a stack trace. It looks for local Git snapshots consistent with the evidence. If several versions fit, it searches nearby source for one extra detail that could distinguish them. It also follows unchanged text to the newest snapshot.

## Try it in a minute

Open **LineWhen.html** in a browser. The two bundled projects are tiny generated Git histories with actual exceptions from the sample programs. No installation or account is needed for the browser.

1. In **soundboard**, click **View trace**. A Python audio meter failed on line 5. The stack has no version ID.
2. Select different tiles to see what was at each reported line. Two of nine commits agree with all three frames.
3. The original demo run used WIDTH = 640. Pick that option under **Check one more line** to narrow the two candidates to one. In a real incident, confirm the line from the deployed copy. If unavailable, keep the tie.
4. Select the meter frame. The statement reported on line 5 is on line 10 of the newest snapshot.
5. Switch to **postbox** for a JavaScript crash. The failing statement was edited. LineWhen declines to assign it a new line number.

## Your own project

**Two or more source folders.** In a modern desktop browser, select **Use my code**. Paste a traceback, add one source directory per release in chronological order and click **Compare snapshots**. Only files whose names appear in parsed frames are read by the app. The browser may enumerate all files in a directory, so select small folders. Give copies with identical folder names different snapshot labels. Clear the folder list before replacing the input trace. Work is in memory. Use **Export findings** for a text summary.

**A local Git repository.** Install Git and Node.js 20 or later. The single file linewhen.mjs contains the entire scanner and report generator. No npm install is required. Extract the ZIP and run from the LineWhen directory. Change the repository and trace paths.

```sh
node linewhen.mjs --repo ../my-app --trace crash.txt --html report.html
```

The terminal prints the likely commit IDs and frame evidence. Open report.html to explore the history. Use a new filename each time. Only output files explicitly requested are written.

```sh
node linewhen.mjs --repo ../my-app --trace crash.txt --ref main --limit 120 --json
node linewhen.mjs --demo offline-demo.html
node linewhen.mjs --help
```

On Windows, invoke Node from PowerShell, using quotes around paths with spaces. Use --trace - to read stdin. The default search covers up to 60 first-parent commits from HEAD. The limit is 300. The newest snapshot is the specified ref. Uncommitted code is excluded. To search another branch, pass its name with --ref. In a shallow repository only local commits are available.

## GitHub Actions

The included workflow runs the tests on Node 20, 22 and 24, rebuilds both deliverables and checks the scanner against synthetic crash reports. It uses read-only repository access.

To analyze a saved trace in this repository, use these steps in a Linux job. In another repository, replace `./` with the LineWhen repository name pinned to a trusted commit. The job must be able to access the action repository.

```yaml
steps:
  - uses: actions/checkout@v4
    with:
      fetch-depth: 0
      persist-credentials: false
  - uses: actions/setup-node@v4
    with:
      node-version: 22
  - uses: ./
    id: linewhen
    with:
      trace: examples/action-trace.txt
      limit: '60'
```

For real use, point `trace` at a file produced by an earlier step. Keep private crash reports out of version control. The action reads the trace on the runner, writes the evidence state and candidate count to the job summary and exposes `state`, `count` and `result` as step outputs. The last output is a path to local JSON. The action does not upload that file. A shallow checkout limits the history available to search.

## Interpret the result

- **Leading version** means the strongest evidence among the scanned snapshots. A different unscanned build could look identical.
- **Tie** means the trace cannot distinguish the highest-ranked candidates. The follow-up looks up to 120 lines on either side of a mapped frame for a short line whose values split those candidates. It minimises the largest remaining group and prefers nearby lines. It never defaults to the newest candidate to break a tie. The UI initially displays the newest tied snapshot for inspection.
- **Partial** means no snapshot supports all mapped frames. This can happen with transformed sources, different branches, incomplete history, or logs combining several versions.
- **Inconclusive** means the highest-ranked snapshot has no positive evidence. File and line numbers alone do not identify a build.
- **Line movement** uses the same file name and unique identical trimmed text. Function names can disambiguate repeated text. Similar-looking or renamed statements can be missed. Identical text can occur by coincidence. No result establishes when the bug was introduced.

## Scoring and scope

The tool parses ordinary Python tracebacks, Node/V8 and many browser JavaScript frames. TypeScript is usable when the locations refer to the scanned source. Resolve source maps first for bundled or minified code. Function scope detection uses indentation or simple JavaScript patterns and is approximate. Methods, decorators, anonymous callbacks, multiline statements, dynamic dispatch and mixed-language stacks may yield weak or misleading evidence.

LineWhen prefers a snapshot supporting every mapped frame, then higher points, then more supported frames. Each frame contributes one weight. A printed line match scores 6, a call to the neighboring function scores 4 and a matching enclosing name scores 2. Missing files score −5. Out-of-range, blank or conflicting printed lines score −4. Inconsistent names score −3. Ambiguous paths and bare locations score 0. These weights are heuristics. Unmatched application file names are listed separately. Some dependency and runtime frames are ignored. File names are case-sensitive. The longest common path suffix wins, and duplicate best suffixes are marked ambiguous.

Use small UTF-8 source files. A scan supports up to 80 parsed frames, 2 MB per matching file and 30 MB of source. Very large repositories may take time because Git reads each snapshot’s tree. The HTML report can only recheck file names captured by the original scan.

## Privacy

Use a trusted local repository. Analysis does not check out revisions, run scanned project code or upload traces. **Treat generated HTML reports as private source archives.** They embed the supplied trace, commit subjects, IDs and matching source files across the scanned history. Text summaries omit full source and trace but may disclose paths and commit IDs. Review before sharing. Confirm any tie-breaking clue privately. Never paste private keys or credentials into a public support thread.

## Reproduce the checks

The development checks require Node 20+, Git and Python 3. Set PYTHON to the Python executable if python3 is unavailable. The build and replay scripts create and remove their own temporary Git repositories and execute only their own example programs.

```sh
npm test
node tools/replay.mjs
npm run build
```

The replay fixture creates two separate 12-commit histories and captures a crash at every revision. It saves each true commit separately and provides the matching engine with only the trace and history. Some versions intentionally produce identical traces. In the development run, Python and Node each yielded six unique correct matches and six ties including the right version. No actual customer project has been benchmarked. These fixtures exercise line shifts and ambiguity. They do not estimate production accuracy.

## Related tools

[Git Stack Expander](https://github.com/shannah/git-stack-expander) displays source at a chosen revision. [git-stacktrace](https://pypi.org/project/git-stacktrace/) relates trace lines to changes in Git. LineWhen focuses on the earlier question of which available snapshots could have produced an unversioned trace and which additional observation can separate tied versions.
