SELECT o.id, o.sku, o.quantity, c.email
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
 WHERE o.created_at BETWEEN ? AND ?
 ORDER BY o.created_at
