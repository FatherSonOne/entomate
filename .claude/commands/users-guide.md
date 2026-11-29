# Update the Entomate User’s Guide

Review the recent Git history and confirm new features and control names in the app. Check access requirements and which options depend on workspace configuration.

1. Edit `frontend/src/components/UsersGuide/guideData.js`. It supplies the signed-in guide at `/guide`, the public guide at `/users-guide`, and the landing-page guide. Preserve accurate sections. Use plain language, short introductions and numbered procedures. Add a concise entry under What’s new and update the guide version and date.
2. Capture current UI screens with sample data. Add matching light and dark WebP files in `frontend/public/guide` and register their dimensions, captions and alt text in `frontend/src/components/UsersGuide/guideShots.ts`.
3. Regenerate the Markdown and public PDF from the repository root. The PDF builder requires Python with ReportLab and Node.js 22.18 or later.

   ```sh
   node frontend/scripts/build-user-guide-md.mjs
   python frontend/scripts/build-user-guide-pdf.py
   ```

4. Review the PDF pages and verify that the landing page and `/users-guide` can view and download the same PDF without signing in.

Scope for this run: $ARGUMENTS
