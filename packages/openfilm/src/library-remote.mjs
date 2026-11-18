// @ts-check
/**
 * 发布库的语义排序能不能问服务方：开关的判定、服务的地址、给用户看的一句话，都在这里（唯一事实源）。
 *
 * 语义排序是服务方做的（`POST /v1/library/search`）：发出去的是**用户的搜索词和类别**，别的什么都不发。
 * 搜索词离开本机，所以只有用户自己点了「开」才发；没开（默认）就只用本机的关键词匹配，一个字都不外发。
 * 「我的音效」的本地 e5 语义路径（studio/server/sfx-semantic.mjs）不经过这里，本机算，不受这个开关影响。
 *
 * 地址走既有机制：`OPENFILM_API_URL` 优先（flavor / 部署 / 本地自建服务可以指到别处），没有就回落上游地址 ——
 * 自有域名还没定，那里是**占位**，等域名定了改这一处即可（不要在别处再写一份域名）。
 */

/** 没有别的地址时回落的上游地址：自有域名未定，这是占位（定了改这里）。 */
export const DEFAULT_API = 'https://openfilm.dev';

/** 打开这个功能会发生什么：用户点开前要看到的一句话。 */
export const REMOTE_REASON = '打开它会把你的搜索词发给服务方（只发搜索词和类别，不发别的），用来做发布库的语义排序。';

/** 为什么搜索词没有发出去：没开，或者被关了。 */
export const REMOTE_OFF_REASON = '发布库的语义排序没有打开：搜索词只在本机匹配，不会发给服务方。';
export const REMOTE_OFF_BY_CHOICE_REASON = '发布库的语义排序被关掉了：搜索词只在本机匹配，不会发给服务方。';

/** 服务方没有回答时的说明（词已经发出去了，结果只用本机的关键词）。 */
export const REMOTE_NO_ANSWER_REASON = '服务方没有回答，结果只用本机的关键词。';

/** @typedef {{ libraryOff: boolean, librarySemanticRemote: boolean }} RemoteSettings */

/**
 * 这些设置下搜索词能不能发出去：`libraryOff` 是既有的总开关（设置里关掉语义搜索），`librarySemanticRemote`
 * 是本轮新增的「用户同意发搜索词」许可（默认没有＝不发）。
 * @param {RemoteSettings} settings
 */
export const remoteAllowed = (settings) => settings.libraryOff !== true && settings.librarySemanticRemote === true;

/**
 * 给用户看的一句话：开了会怎样，没开为什么没开。
 * @param {RemoteSettings} settings
 */
export const remoteReason = (settings) => settings.libraryOff === true ? REMOTE_OFF_BY_CHOICE_REASON
  : settings.librarySemanticRemote === true ? REMOTE_REASON : REMOTE_OFF_REASON;
