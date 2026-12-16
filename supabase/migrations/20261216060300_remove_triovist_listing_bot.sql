drop function if exists public.triovist_listing_bot_v1(text, jsonb);
drop function if exists triovist_listing_bot_private.run(text, jsonb);
revoke all on schema triovist_listing_bot_private from public, anon, authenticated;

do $$
begin
  lock table triovist_listing_bot_private.events in access exclusive mode;
  if not exists (select 1 from triovist_listing_bot_private.events) then
    drop table triovist_listing_bot_private.events;
    drop schema triovist_listing_bot_private;
  end if;
end;
$$;
