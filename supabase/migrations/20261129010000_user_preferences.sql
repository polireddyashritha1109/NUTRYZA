create table if not exists public.nutryza_user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  preferences jsonb not null default '{"favorites":[],"savedPlans":[]}'::jsonb
    check (jsonb_typeof(preferences) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.nutryza_user_preferences enable row level security;

revoke all on public.nutryza_user_preferences from anon;
grant select, insert, update, delete on public.nutryza_user_preferences to authenticated;

drop policy if exists "Users can read their Nutryza preferences" on public.nutryza_user_preferences;
create policy "Users can read their Nutryza preferences"
  on public.nutryza_user_preferences for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can create their Nutryza preferences" on public.nutryza_user_preferences;
create policy "Users can create their Nutryza preferences"
  on public.nutryza_user_preferences for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists "Users can update their Nutryza preferences" on public.nutryza_user_preferences;
create policy "Users can update their Nutryza preferences"
  on public.nutryza_user_preferences for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "Users can delete their Nutryza preferences" on public.nutryza_user_preferences;
create policy "Users can delete their Nutryza preferences"
  on public.nutryza_user_preferences for delete to authenticated
  using (auth.uid() = user_id);

do $$
begin
  alter publication supabase_realtime add table public.nutryza_user_preferences;
exception
  when duplicate_object then null;
end
$$;
