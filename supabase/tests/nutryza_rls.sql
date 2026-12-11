begin;

select plan(18);

select ok(to_regclass('public.nutryza_profiles') is not null, 'profile table exists');
select ok(to_regclass('public.nutryza_food_entries') is not null, 'food-entry table exists');
select ok(to_regclass('public.nutryza_user_preferences') is not null, 'user-preferences table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.nutryza_profiles'::regclass), 'profile row-level security is enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.nutryza_food_entries'::regclass), 'food-entry row-level security is enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.nutryza_user_preferences'::regclass), 'user-preferences row-level security is enabled');
select ok(not has_table_privilege('anon', 'public.nutryza_profiles', 'select'), 'anonymous role cannot read profiles');
select ok(not has_table_privilege('anon', 'public.nutryza_food_entries', 'select'), 'anonymous role cannot read food entries');
select ok(not has_table_privilege('anon', 'public.nutryza_user_preferences', 'select'), 'anonymous role cannot read user preferences');
select ok(has_table_privilege('authenticated', 'public.nutryza_profiles', 'select'), 'authenticated role can query profiles through RLS');
select ok(has_table_privilege('authenticated', 'public.nutryza_food_entries', 'select'), 'authenticated role can query entries through RLS');
select ok(has_table_privilege('authenticated', 'public.nutryza_user_preferences', 'select'), 'authenticated role can query preferences through RLS');
select ok((select count(*) = 4 and bool_and(coalesce(qual, with_check, '') like '%auth.uid()%')
  from pg_policies where schemaname = 'public' and tablename = 'nutryza_profiles'), 'all profile policies are owner-scoped');
select ok((select count(*) = 4 and bool_and(coalesce(qual, with_check, '') like '%auth.uid()%')
  from pg_policies where schemaname = 'public' and tablename = 'nutryza_food_entries'), 'all entry policies are owner-scoped');
select ok((select count(*) = 4 and bool_and(coalesce(qual, with_check, '') like '%auth.uid()%')
  from pg_policies where schemaname = 'public' and tablename = 'nutryza_user_preferences'), 'all preference policies are owner-scoped');
select ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'nutryza_profiles'), 'profile changes are published for realtime sync');
select ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'nutryza_food_entries'), 'food-entry changes are published for realtime sync');
select ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'nutryza_user_preferences'), 'preference changes are published for realtime sync');

select * from finish();
rollback;
