# Mug Shop

A small online store that sells coffee mugs. A mock project used to practise a spec-driven agent workflow, not a real business.

## Language

**Product**:
A mug design that the shop sells, with a name, description and image.
_Avoid_: Item, SKU, mug listing

**Variant**:
One purchasable size of a Product (Small, Medium or Large). Carries its own price and stock.
_Avoid_: Option, size option, SKU

**Cart**:
The Variants a Customer intends to buy before checkout. Only a signed-in Customer can add to it.
_Avoid_: Basket, bag

**Customer**:
A signed-up shopper who can check out and see their own Orders.
_Avoid_: User, buyer, client

**Admin**:
A seller-side person who manages Products and fulfils Orders through the admin screen.
_Avoid_: Seller, staff, manager

**Order**:
A Customer's completed checkout, with a shipping address and the Variants bought. Starts Paid.
_Avoid_: Purchase, transaction

**Order line**:
One Variant on an Order, with its quantity and the name, size and price as they were at purchase.
_Avoid_: Order item, line item

**Paid / Shipped / Cancelled**:
The three states of an Order. Paid is the start state, Shipped is set by an Admin, Cancelled is set by an Admin on a Paid Order and returns stock.
_Avoid_: Delivered, refunded, pending

**Archived**:
A Product hidden from the shop by an Admin, kept so old Orders still make sense.
_Avoid_: Deleted, removed, disabled
