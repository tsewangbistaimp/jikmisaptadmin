-- ============================================================================
-- Extra service items: the server updates the booking total
--
-- Problem: in Edit Booking, adding or removing an extra item (laundry,
-- breakfast, ...) was two separate browser calls: save the item, then save a
-- new total the BROWSER had calculated from the number it loaded earlier.
--   - Two staff editing the same booking could overwrite each other's total.
--   - If the second call failed, the item was saved but the total was wrong.
--   - A catalog item's price came from the browser, not the price list.
--   - payment_status was not updated (a "paid" booking stayed "paid" after
--     an extra charge was added).
--
-- Fix: two functions that do everything in ONE database transaction, with
-- the booking row locked so two edits wait for each other instead of
-- overwriting. Permissions stay the same as the table rules:
--   add_booking_service_item     any active staff
--   remove_booking_service_item  admins only
-- ============================================================================

create or replace function public.add_booking_service_item(
  p_booking_id uuid,
  p_service_id uuid default null,
  p_name text default null,
  p_unit_price numeric default null,
  p_quantity int default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
  v_service public.services;
  v_name text;
  v_price numeric;
  v_qty int;
  v_item public.booking_services;
  v_new_total numeric;
begin
  if not public.is_active_staff() then
    raise exception 'Not authorized to add items';
  end if;

  -- Lock the booking so a second edit waits for this one to finish.
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found';
  end if;

  if p_service_id is not null then
    -- Catalog item: name and price always come from the price list.
    select * into v_service from public.services where id = p_service_id;
    if not found or v_service.status <> 'active' then
      raise exception 'This service is not available';
    end if;
    v_name := v_service.name;
    v_price := v_service.price;
    v_qty := 1;
  else
    -- Custom item typed in by staff.
    v_name := trim(coalesce(p_name, ''));
    v_price := p_unit_price;
    v_qty := coalesce(p_quantity, 1);
    if v_name = '' then
      raise exception 'Enter a name for the item';
    end if;
    if v_price is null or v_price < 0 then
      raise exception 'Enter a valid price';
    end if;
    if v_qty < 1 then
      raise exception 'Quantity must be at least 1';
    end if;
  end if;

  insert into public.booking_services (booking_id, service_id, name, unit_price, quantity)
  values (p_booking_id, p_service_id, v_name, v_price, v_qty)
  returning * into v_item;

  v_new_total := v_booking.total_amount + v_price * v_qty;

  update public.bookings
  set total_amount = v_new_total,
      payment_status = case
        when advance_paid <= 0 then 'unpaid'
        when advance_paid >= v_new_total then 'paid'
        else 'partial'
      end
  where id = p_booking_id;

  return jsonb_build_object('item', to_jsonb(v_item), 'total_amount', v_new_total);
end;
$$;

grant execute on function public.add_booking_service_item(uuid, uuid, text, numeric, int) to authenticated;

create or replace function public.remove_booking_service_item(p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.booking_services;
  v_booking public.bookings;
  v_new_total numeric;
begin
  -- Same rule as before: only admins may remove an item after the fact.
  if not public.is_admin() then
    raise exception 'Only an admin can remove items';
  end if;

  select * into v_item from public.booking_services where id = p_item_id;
  if not found then
    raise exception 'Item not found';
  end if;

  select * into v_booking from public.bookings where id = v_item.booking_id for update;

  v_new_total := v_booking.total_amount - v_item.unit_price * v_item.quantity;
  if v_new_total < v_booking.advance_paid then
    raise exception 'Can''t remove: the total would drop below the amount already paid';
  end if;

  delete from public.booking_services where id = p_item_id;

  update public.bookings
  set total_amount = v_new_total,
      payment_status = case
        when advance_paid <= 0 then 'unpaid'
        when advance_paid >= v_new_total then 'paid'
        else 'partial'
      end
  where id = v_booking.id;

  return jsonb_build_object('total_amount', v_new_total);
end;
$$;

grant execute on function public.remove_booking_service_item(uuid) to authenticated;
