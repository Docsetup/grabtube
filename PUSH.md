# Push this to GitHub

The repo is already committed (37 files, 3.5 MB, no secrets).

## If you can run one command

```bash
cd /app
git remote add origin https://github.com/YOUR_USERNAME/grabtube.git
git push -u origin master
```

You need a token from https://github.com/settings/tokens (scope: `repo`).
When git asks for a password, paste that token.

## If you can only use a browser (no terminal)

1. Download **`grabtube-source.zip`** from the file panel.
2. Unzip it anywhere.
3. Go to https://github.com/new → name `grabtube` → **Public** → Create.
4. Click **"uploading an existing file"** → drag the *contents* of the unzipped
   folder in (not the folder itself) → **Commit changes**.

Then continue with DEPLOY.md steps 1–4.
