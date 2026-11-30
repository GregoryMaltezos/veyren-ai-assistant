# Source and dependency notices

The existing application modules were selected from the project owner's development source. Portfolio adapters, tests, fictional fixtures and documentation were prepared with AI assistance. Existing Git history and author email metadata are excluded.

Dependencies are obtained through npm rather than vendored. Review the exact package license files installed by `npm ci` when redistributing a packaged derivative. No dependency distribution is included in this repository.

The runnable JavaScript core uses Node built-ins only. `db/schema.ts` is a Drizzle schema reference from the private application, not imported by the demonstration. An optional separately installed Ollama model is governed by its own model license. No weights, catalogue exports, scraped material or product images are included.

The root LICENSE reserves project-source rights; it does not assert that the entire application is MIT-licensed. Public hosting of these selected sources follows the project owner's explicit publication authorization.
