# Catalogue structure, per-branch import and missing costs

**Why:** the owner has one organized product file and separate files per branch, none with costs, and does not want to set up each product by hand.

**Approaches:** (1) migration for the structure plus the existing CSV import for products (chosen: products stay reviewable, branches use the same screen); (2) migration that also adds products (rejected: the owner asked for none, and stock would bypass the opening count); (3) matching costs by family or brand (rejected: the owner wants code and name only).

**Decisions**
- Migration `20261224100000` adds families, sub-families, categories and brands only. Existing names keep their ID and products. It is repeatable.
- Merging an import row adds its quantity to the selected branch only if that branch was never counted. Importing a file again changes no stock. Products with unplaced stock are skipped and reported. A blank category is filled; a chosen one is kept.
- The Products page shows products in stock and units for each branch in view.
- "Fill missing costs" (admin) takes costs from a file or from products in the app. Exact code first, then the same code without punctuation. A different name, size or cost must be ticked by the admin. An existing cost is never changed.

**Limit:** filling a cost does not revalue stock already received at zero.
