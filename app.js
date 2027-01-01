import express from "express";
import mysql from "mysql2/promise";

const app = express();
app.use(express.json());
const db = { host: "localhost", user: "root", password: "" };
let pool;

async function init() {
  const conn = await mysql.createConnection(db);
  await conn.query("CREATE DATABASE IF NOT EXISTS retail_store");
  await conn.end();
  pool = mysql.createPool({ ...db, database: "retail_store" });

  await pool.query(`CREATE TABLE IF NOT EXISTS Suppliers (
    SupplierID INT AUTO_INCREMENT PRIMARY KEY, SupplierName TEXT, ContactNumber TEXT)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS Products (
    ProductID INT AUTO_INCREMENT PRIMARY KEY, ProductName TEXT, Price DECIMAL(10,2),
    StockQuantity INT, SupplierID INT,
    FOREIGN KEY (SupplierID) REFERENCES Suppliers(SupplierID))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS Sales (
    SaleID INT AUTO_INCREMENT PRIMARY KEY, ProductID INT, QuantitySold INT, SaleDate DATE,
    FOREIGN KEY (ProductID) REFERENCES Products(ProductID))`);
}

//! Helpers
const q = (sql, p = []) => pool.execute(sql, p).then(([r]) => r);
const notFound = (res) => res.status(404).json({ message: "Not found" });
const check = (res, r, message) =>
  r.affectedRows ? res.json({ message }) : notFound(res);

const read = (path, sql) =>
  app.get(path, async (req, res) =>
    res.json(await q(sql, Object.values(req.params))),
  );

const change = (method, path, sql, message) =>
  app[method](path, async (req, res) =>
    check(res, await q(sql, Object.values(req.params)), message),
  );

const create = (path, table, cols, idName) =>
  app.post(path, async (req, res) => {
    const r = await q(
      `INSERT INTO ${table} (${cols.join()}) VALUES (${cols.map(() => "?").join()})`,
      cols.map((c) => req.body[c]),
    );
    res.status(201).json({ [idName]: r.insertId });
  });

const update = (path, table, cols, idName) =>
  app.put(path, async (req, res) => {
    const r = await q(
      `UPDATE ${table} SET ${cols.map((c) => `${c}=COALESCE(?,${c})`).join()} WHERE ${idName}=?`,
      [...cols.map((c) => req.body[c] ?? null), req.params.id],
    );
    check(res, r, "Updated");
  });

const productCols = ["ProductName", "Price", "StockQuantity", "SupplierID"];
const supplierCols = ["SupplierName", "ContactNumber"];

//! Products
create("/products", "Products", productCols, "ProductID");
read("/products", "SELECT * FROM Products");
app.get("/products/:id", async (req, res) => {
  const [row] = await q("SELECT * FROM Products WHERE ProductID = ?", [
    req.params.id,
  ]);
  row ? res.json(row) : notFound(res);
});
update("/products/:id", "Products", productCols, "ProductID");
change(
  "delete",
  "/products/:id",
  "DELETE FROM Products WHERE ProductID = ?",
  "Deleted",
);

//! Suppliers
create("/suppliers", "Suppliers", supplierCols, "SupplierID");
read("/suppliers", "SELECT * FROM Suppliers");
update("/suppliers/:id", "Suppliers", supplierCols, "SupplierID");
change(
  "delete",
  "/suppliers/:id",
  "DELETE FROM Suppliers WHERE SupplierID = ?",
  "Deleted",
);

// Sales
create("/sales", "Sales", ["ProductID", "QuantitySold", "SaleDate"], "SaleID");
read("/sales", "SELECT * FROM Sales");
read("/sales/product/:id", "SELECT * FROM Sales WHERE ProductID = ?");

//! Schema changes
for (const [path, sql] of [
  ["add-category", "ALTER TABLE Products ADD COLUMN Category VARCHAR(100)"],
  ["remove-category", "ALTER TABLE Products DROP COLUMN Category"],
  ["contact-number", "ALTER TABLE Suppliers MODIFY ContactNumber VARCHAR(15)"],
  [
    "product-name-not-null",
    "ALTER TABLE Products MODIFY ProductName TEXT NOT NULL",
  ],
])
  app.patch(`/schema/${path}`, async (req, res) => {
    await pool.query(sql);
    res.json({ message: "Done" });
  });

//! Seed and actions
app.post("/seed", async (req, res) => {
  const exists = await q(
    "SELECT 1 FROM Suppliers WHERE SupplierName = 'FreshFoods'",
  );
  if (exists.length) return res.status(409).json({ message: "Already seeded" });

  const s = await q(
    "INSERT INTO Suppliers (SupplierName, ContactNumber) VALUES ('FreshFoods', '01001234567')",
  );
  const ids = [];
  for (const [name, price, stock] of [
    ["Milk", 15, 50],
    ["Bread", 10, 30],
    ["Eggs", 20, 40],
  ]) {
    const r = await q(
      "INSERT INTO Products (ProductName, Price, StockQuantity, SupplierID) VALUES (?, ?, ?, ?)",
      [name, price, stock, s.insertId],
    );
    ids.push(r.insertId);
  }
  await q(
    "INSERT INTO Sales (ProductID, QuantitySold, SaleDate) VALUES (?, 2, '2025-05-20')",
    [ids[0]],
  );
  res.status(201).json({ message: "Seeded" });
});
change(
  "patch",
  "/update-bread-price",
  "UPDATE Products SET Price = 25 WHERE ProductName = 'Bread'",
  "Updated",
);
change(
  "delete",
  "/delete-eggs",
  "DELETE FROM Products WHERE ProductName = 'Eggs'",
  "Deleted",
);

//! Reports
read(
  "/reports/total-sold",
  `SELECT p.ProductID, p.ProductName, COALESCE(SUM(s.QuantitySold),0) AS TotalSold
   FROM Products p LEFT JOIN Sales s ON p.ProductID = s.ProductID
   GROUP BY p.ProductID, p.ProductName`,
);
read(
  "/reports/highest-stock",
  "SELECT * FROM Products ORDER BY StockQuantity DESC LIMIT 1",
);
read(
  "/reports/suppliers-f",
  "SELECT * FROM Suppliers WHERE SupplierName LIKE 'F%'",
);
read(
  "/reports/never-sold",
  `SELECT p.* FROM Products p LEFT JOIN Sales s ON p.ProductID = s.ProductID
   WHERE s.SaleID IS NULL`,
);
read(
  "/reports/sales-details",
  `SELECT p.ProductName, s.QuantitySold, s.SaleDate
   FROM Sales s JOIN Products p ON s.ProductID = p.ProductID`,
);

app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
init()
  .then(() =>
    app.listen(3000, () => console.log("Server running on port 3000")),
  )
  .catch((err) => console.error("Database error:", err.message));
