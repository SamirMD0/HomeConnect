-- "Store" and "STORE" in one branch are the same name to the people choosing a place.
CREATE UNIQUE INDEX "warehouses_branchId_lower_name_key" ON "warehouses"("branchId", lower("name"));
