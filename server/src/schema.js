export async function ensureSchema(pool) {
  await pool.query(`
    create table if not exists users (
      id serial primary key,
      name text not null,
      auth_id text unique,
      created_at timestamptz not null default now()
    );

    alter table users add column if not exists auth_id text;
    create unique index if not exists users_auth_id_unique on users (auth_id);

    alter table users add column if not exists currency text not null default 'ALL';
    alter table users drop constraint if exists users_currency_check;
    alter table users add constraint users_currency_check
      check (currency in ('EUR', 'USD', 'ALL'));

    create table if not exists categories (
      user_id int not null references users(id),
      slug text not null,
      name text not null,
      color text not null,
      sort_order int not null,
      primary key (user_id, slug)
    );

    create table if not exists income (
      user_id int not null references users(id),
      month date not null,
      amount int not null check (amount >= 0),
      site_amount int not null default 0 check (site_amount >= 0),
      prepaid boolean not null default false,
      early_wage int not null default 0 check (early_wage >= 0),
      primary key (user_id, month)
    );

    alter table income add column if not exists prepaid boolean not null default false;
    alter table income add column if not exists early_wage int not null default 0;
    alter table income add column if not exists next_amount int;
    alter table income drop constraint if exists income_next_amount_check;
    alter table income add constraint income_next_amount_check
      check (next_amount is null or next_amount >= 0);

    create table if not exists transactions (
      id serial primary key,
      user_id int not null references users(id),
      amount int not null check (amount > 0),
      description text not null,
      category_slug text not null,
      people text[] not null default '{}',
      spent_on date not null,
      weekend boolean not null default false,
      sort_order int not null default 0,
      fixed boolean not null default false,
      created_at timestamptz not null default now(),
      foreign key (user_id, category_slug) references categories(user_id, slug)
    );

    create table if not exists fixed_templates (
      id serial primary key,
      user_id int not null references users(id) on delete cascade,
      amount int not null check (amount > 0),
      description text not null,
      category_slug text not null,
      day_of_month int not null check (day_of_month >= 1 and day_of_month <= 31),
      active boolean not null default true,
      sort_order int not null default 0,
      created_at timestamptz not null default now(),
      foreign key (user_id, category_slug) references categories(user_id, slug)
    );

    create table if not exists savings_transfers (
      id serial primary key,
      user_id int not null references users(id) on delete cascade,
      amount int not null check (amount > 0),
      direction text not null check (direction in ('in', 'out')),
      transferred_on date not null,
      created_at timestamptz not null default now()
    );

    create index if not exists savings_transfers_user_idx
      on savings_transfers (user_id, transferred_on desc, id desc);

    create table if not exists site_money_entries (
      id serial primary key,
      user_id int not null references users(id) on delete cascade,
      title text not null,
      amount int not null check (amount > 0),
      received_on date not null,
      created_at timestamptz not null default now()
    );

    create index if not exists site_money_entries_user_idx
      on site_money_entries (user_id, received_on desc, id desc);

    create table if not exists bill_splits (
      id serial primary key,
      from_user_id int not null references users(id) on delete cascade,
      to_user_id int not null references users(id) on delete cascade,
      amount_total int not null check (amount_total > 0),
      amount_friend int not null check (amount_friend > 0),
      description text not null,
      category_slug text not null,
      spent_on date not null,
      status text not null default 'pending'
        check (status in ('pending', 'accepted', 'declined')),
      from_tx_id int references transactions(id) on delete set null,
      to_tx_id int references transactions(id) on delete set null,
      created_at timestamptz not null default now(),
      responded_at timestamptz,
      from_ack_at timestamptz,
      check (amount_friend <= amount_total),
      check (from_user_id <> to_user_id)
    );

    alter table bill_splits add column if not exists from_ack_at timestamptz;
    alter table bill_splits add column if not exists group_id uuid;

    update bill_splits
    set group_id = gen_random_uuid()
    where group_id is null;

    alter table bill_splits alter column group_id set default gen_random_uuid();

    create index if not exists bill_splits_to_pending_idx
      on bill_splits (to_user_id, status, created_at desc);
    create index if not exists bill_splits_from_month_idx
      on bill_splits (from_user_id, spent_on desc, id desc);
    create index if not exists bill_splits_from_accept_notice_idx
      on bill_splits (from_user_id, status, from_ack_at, responded_at desc);
    create index if not exists bill_splits_group_idx
      on bill_splits (group_id, id);

    alter table transactions
      add column if not exists fixed_template_id int
      references fixed_templates(id) on delete set null;

    create index if not exists transactions_user_spent_idx on transactions (user_id, spent_on desc);
    create index if not exists fixed_templates_user_idx on fixed_templates (user_id, sort_order, id);
    create index if not exists transactions_fixed_template_idx
      on transactions (user_id, fixed_template_id, spent_on)
      where fixed_template_id is not null;
    create unique index if not exists users_name_unique_ci on users (lower(name));
  `);
}
