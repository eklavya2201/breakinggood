# "Run with breakinggood" Badge

Add this badge to your project's `README.md` so readers can clone, set up, and run your app with a single command:

```markdown
[![Run with breakinggood](https://img.shields.io/badge/run%20with-breakinggood-10b981?style=flat-square)](https://github.com/eklavya2201/breakinggood#what-it-actually-does)
```

Right below the badge, paste the one-liner for your repository:

```sh
npx breakinggood https://github.com/<owner>/<repo>
```

You can also generate this snippet pre-filled for your current git remote (or any URL) with:

```sh
npx breakinggood badge
npx breakinggood badge https://github.com/<owner>/<repo>
```

## What the badge links to

The badge links to the [What it actually does](https://github.com/eklavya2201/breakinggood#what-it-actually-does) section in the `breakinggood` README so contributors know how the repo will be cloned, scanned, and started before running `npx breakinggood`.
