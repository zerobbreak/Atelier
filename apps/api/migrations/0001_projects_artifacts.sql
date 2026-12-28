create table projects (
  owner_id    text not null check (char_length(owner_id) between 1 and 128), -- JWT sub
  id          uuid not null,                                 -- Project.id from atelier.json
  name        text not null check (char_length(name) between 1 and 80),
  created_at  timestamptz not null,
  updated_at  timestamptz not null default now(),
  primary key (owner_id, id)
);
create table artifacts (
  id          uuid primary key default gen_random_uuid(),
  owner_id    text not null,
  project_id  uuid not null,
  claude_id   text not null check (claude_id ~ '^[A-Za-z0-9-]{8,64}$'),
  url         text not null,
  title       text check (title is null or char_length(title) between 1 and 200),
  added_at    timestamptz not null default now(),
  foreign key (owner_id, project_id) references projects (owner_id, id) on delete cascade,
  unique (owner_id, project_id, claude_id)
);
create index artifacts_owner_project_added on artifacts (owner_id, project_id, added_at desc);
