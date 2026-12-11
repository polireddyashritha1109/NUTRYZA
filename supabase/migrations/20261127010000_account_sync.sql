create table if not exists public.nutryza_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  profile jsonb not null check (jsonb_typeof(profile) = 'object'),
  updated_at timestamptz not null default now()
);

create table if not exists public.nutryza_food_entries (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  food_id text not null,
  food_snapshot jsonb check (food_snapshot is null or jsonb_typeof(food_snapshot) = 'object'),
  grams numeric not null check (grams > 0 and grams <= 10000),
  entry_date date not null,
  deleted_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists nutryza_food_entries_user_date_idx
  on public.nutryza_food_entries (user_id, entry_date);

alter table public.nutryza_profiles enable row level security;
alter table public.nutryza_food_entries enable row level security;

revoke all on public.nutryza_profiles from anon;
revoke all on public.nutryza_food_entries from anon;
grant select, insert, update, delete on public.nutryza_profiles to authenticated;
grant select, insert, update, delete on public.nutryza_food_entries to authenticated;

drop policy if exists "Users can read their Nutryza profile" on public.nutryza_profiles;
create policy "Users can read their Nutryza profile"
  on public.nutryza_profiles for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can create their Nutryza profile" on public.nutryza_profiles;
create policy "Users can create their Nutryza profile"
  on public.nutryza_profiles for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists "Users can update their Nutryza profile" on public.nutryza_profiles;
create policy "Users can update their Nutryza profile"
  on public.nutryza_profiles for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "Users can delete their Nutryza profile" on public.nutryza_profiles;
create policy "Users can delete their Nutryza profile"
  on public.nutryza_profiles for delete to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can read their Nutryza food entries" on public.nutryza_food_entries;
create policy "Users can read their Nutryza food entries"
  on public.nutryza_food_entries for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can create their Nutryza food entries" on public.nutryza_food_entries;
create policy "Users can create their Nutryza food entries"
  on public.nutryza_food_entries for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists "Users can update their Nutryza food entries" on public.nutryza_food_entries;
create policy "Users can update their Nutryza food entries"
  on public.nutryza_food_entries for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "Users can delete their Nutryza food entries" on public.nutryza_food_entries;
create policy "Users can delete their Nutryza food entries"
  on public.nutryza_food_entries for delete to authenticated
  using (auth.uid() = user_id);

do $$
begin
  alter publication supabase_realtime add table public.nutryza_profiles;
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  alter publication supabase_realtime add table public.nutryza_food_entries;
exception
  when duplicate_object then null;
end
$$;
