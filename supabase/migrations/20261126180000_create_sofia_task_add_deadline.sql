-- Sofia/Edith: prazo opcional (p_deadline, data) ao criar tarefa.
-- Grava como meia-noite UTC, igual ao seletor de data do Brain.
drop function if exists public.create_sofia_task(text, text, text, text, text, text);

create function public.create_sofia_task(
  p_client_name text,
  p_account_name text,
  p_sku_reference text,
  p_title text,
  p_description text,
  p_assignee_name text default null,
  p_deadline date default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_client_id uuid;
  v_account_id uuid;
  v_assignee_id uuid;
  v_task_id uuid;
begin
  select id into v_client_id from public.clients where lower(name) = lower(p_client_name) limit 1;
  if v_client_id is null then
    raise exception 'Cliente não encontrado: %', p_client_name;
  end if;

  if p_account_name is not null then
    select id into v_account_id from public.accounts
      where client_id = v_client_id and lower(account_name) = lower(p_account_name) limit 1;
    if v_account_id is null then
      raise exception 'Conta não encontrada para o cliente %: %', p_client_name, p_account_name;
    end if;
  end if;

  if p_assignee_name is not null and length(trim(p_assignee_name)) > 0 then
    select id into v_assignee_id from public.profiles where lower(full_name) = lower(p_assignee_name) limit 1;
    if v_assignee_id is null then
      raise exception 'Responsável não encontrado: %', p_assignee_name;
    end if;
  end if;

  insert into public.tasks (client_id, account_id, sku_reference, title, description, stage, priority, deadline)
  values (v_client_id, v_account_id, p_sku_reference, p_title, p_description, 'todo', 'medium',
          case when p_deadline is null then null else (p_deadline::timestamp at time zone 'UTC') end)
  returning id into v_task_id;

  if v_assignee_id is not null then
    insert into public.task_assignees (task_id, user_id) values (v_task_id, v_assignee_id);
  else
    insert into public.notifications (user_id, title, message, link)
    select ur.user_id,
           'Tarefa criada sem responsável',
           p_title,
           '/projects/tasks?taskId=' || v_task_id
    from public.user_roles ur
    where ur.role = 'admin';
  end if;

  return v_task_id;
end;
$function$;

revoke all on function public.create_sofia_task(text, text, text, text, text, text, date) from public, anon, authenticated;
grant execute on function public.create_sofia_task(text, text, text, text, text, text, date) to service_role;
