//! Only this transport is granted the old Linear account. No token, arbitrary
//! URL, database key or CLI side effect is available to the package.
use super::*;
use crate::plugin_store::extensions::Active;
type ReadTool<'a> = &'a mut dyn FnMut(&str, Value) -> Result<Value, String>;

pub(in crate::station) fn read(
    core: &crate::Core,
    source: &Active,
    job: Option<&str>,
    consume: impl Fn(&str, Value, ReadTool<'_>) -> Result<Batch, String>,
) -> Result<Value, String> {
    let home = &core.home;
    let query = |http: &Http, token: &str| {
        let mut session = mcp::Session::connect(http, token)?;
        let tools = session.tools()?;
        let (account, user, legacy) = issues::identity(&mut session, &tools)?;
        if db::feed(&db::open(home)?, LINEAR)?.is_some_and(|f| f.account != account) {
            return Err(crate::language::text("Account changed. Disconnect the original account first.", "账号已变化，请先断开原账号").into());
        }
        let ctx = json!({"tools":tools,"user":user,"legacy":legacy});
        let mut call = |tool: &str, args: Value| {
            let op = tool.replace('_', "").to_ascii_lowercase();
            if !tools.iter().any(|s| s == tool)
                || !matches!(
                    op.as_str(),
                    "listissues" | "getissue" | "queryissueactivity"
                )
                || op == "listissues"
                    && (if legacy {
                        args["assignee"] != "me"
                    } else {
                        args["view"]["userId"] != user || args["view"]["facet"] != "assigned"
                    })
            {
                return Err(crate::language::text("This tool isn’t available to the source", "该工具未向来源开放").into());
            }
            source.check(home)?;
            session.call(tool, args)
        };
        let items = consume(&account, ctx, &mut call)?;
        Ok((account, items))
    };
    let check = || crate::station::require_driver(core, &db::open(home)?, "work-station");
    if let Some(job) = job {
        return connect_with(home, job, query, Some((core, source)));
    }
    let _lease = files::lock(home, LINEAR)?;
    let mut conn = db::open(home)?;
    let state = db::feed(&conn, LINEAR)?.ok_or(crate::language::text("Connect Linear first", "请先连接 Linear"))?;
    if !state.oauth {
        // Keep the older GraphQL credential slot isolated until reauthorization.
        let token = auth::read(home, LINEAR, state.remembered)?;
        let client = http::Client::new(LINEAR, &token)?;
        if super::super::providers::identity(&client, LINEAR)? != state.account {
            return Err(crate::language::text("Account changed", "账号已变化").into());
        }
        let mut state = state;
        let items = super::super::providers::fetch(&client, &mut state)?;
        check()?;
        return source.commit(home, || commit(&mut conn, state, items));
    }
    let (account, items) = authorized(home, &state, query)?;
    if state.account != account {
        return Err(crate::language::text("Account changed", "账号已变化").into());
    }
    check()?;
    source.commit(home, || commit(&mut conn, state, items))
}
