<script setup lang="ts">
/**
 * 「同步」设置区。
 *
 * 只负责选择同步方式，以及 settings.json 是否参与同步、怎么推拉。具体连接配置由
 * `sync-providers/` 下的表单负责，通过 `providerForm` 注册表按当前 provider 挂载。
 *
 * 表单不接 props：外壳不认识任何 provider 的配置形状，表单直接从 store 取自己的配置块。
 *
 * 新增一种同步方式：
 * 1. `packages/types` 的 `SyncProvider` 加字面量，Rust `models::SyncProvider` 加变体；
 * 2. 配置块：TS `SyncProviders` + Rust `SyncProviders` + `defaultSettings` + `Default`，
 *    并在 Rust `AppSettings::provider_config` 里指定用哪一份；
 * 3. `sync-providers/<XxxForm>.vue` 参照 `WebDavForm.vue`；
 * 4. 下面的 `providerOptions` 与 `providerForm` 各加一项；
 * 5. `zh-cn.json` / `en.json` 加 `settings.sync.*`，两份键对键对齐；
 * 6. Rust `sync` 模块补该 provider 的远端结构映射，凭据字段进 LOCAL_ONLY。
 *
 * 同一家服务的预设不用新建表单：`providerForm` 指到已有表单与它那份配置块即可，
 * Rust 侧的 `client_for` 共用同一个客户端。
 */
import { computed, onMounted, ref, type Component } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  Switch,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@viz-annotate/ui';
import { useConfirm, useToast } from '@viz-annotate/composables';
import { formatDateTime } from '@viz-annotate/i18n';
import type {
  AgentConfig,
  ProviderBlock,
  RateLimitState,
  SettingsConflict,
  SyncProvider,
} from '@viz-annotate/types';
import { tauri } from '@/api';
import { decodeError } from '@/api/invoke';
import CheckList from '@/components/shared/CheckList.vue';
import { providerLabel } from '@/lib/provider';
import { armPauseResume, pauseClock } from '@/lib/syncPause';
import BaseSettingSection from './BaseSettingSection.vue';
import BaseSettingCard from './BaseSettingCard.vue';
import BaseSettingRow from './BaseSettingRow.vue';
import BaseSettingDivider from './BaseSettingDivider.vue';
import SettingActionButton from './SettingActionButton.vue';
import WebDavForm from './sync-providers/WebDavForm.vue';
import { useSyncProviderForm } from './sync-providers/useSyncProviderForm';

const { t } = useI18n();
const { appStore, save } = useSyncProviderForm();
const { confirm } = useConfirm();
const toast = useToast();

/** 同步方式选项表 */
const providerOptions = [
  { value: 'none', labelKey: 'settings.sync.providerNone' },
  { value: 'webdav', labelKey: 'settings.sync.providerWebdav' },
  { value: 'nutstore', labelKey: 'settings.sync.providerNutstore' },
];

/** provider → 连接表单，缺项表示该 provider 无连接配置 */
const providerForm: Partial<
  Record<SyncProvider, { component: Component; block: ProviderBlock; endpointLocked?: boolean }>
> = {
  webdav: { component: WebDavForm, block: 'webdav' },
  nutstore: { component: WebDavForm, block: 'nutstore', endpointLocked: true },
};

const provider = computed(() => appStore.settings.syncProvider);
const activeForm = computed(() => providerForm[provider.value] ?? null);

/** 一个动作跑着时其余按钮都锁住：推、拉、删动的都是同一份配置 */
type SyncAction =
  | 'pushSettings'
  | 'pullSettings'
  | 'removeRemoteSettings'
  | 'pushAgent'
  | 'pullAgent'
  | 'removeRemoteAgent'
  | '';

const busy = ref<SyncAction>('');
const conflicts = ref<SettingsConflict[]>([]);
const selectedCopies = ref<string[]>([]);

/**
 * agent.json 的两个同步开关。
 *
 * 它们在 agent.json 里，不在 settings.json：每个配置文件自带自己的同步意愿。
 */
const agentConfig = ref<AgentConfig | null>(null);

async function reloadAgent() {
  try {
    agentConfig.value = await tauri.loadAgentConfig();
  } catch (e) {
    console.error('[sync] Agent 配置读取失败:', e);
  }
}

async function saveAgent() {
  if (!agentConfig.value) return;
  try {
    await tauri.saveAgentConfig(agentConfig.value);
  } catch (e) {
    toast.error(String(e));
  }
}

/** 限流暂停的状态。有它就说明自动推送在歇 */
const rateLimit = ref<RateLimitState | null>(null);

async function reloadRateLimit() {
  rateLimit.value = await tauri.syncRateLimitState().catch(() => null);
  // 手动操作触发的限流自己报错了，只约好到点恢复
  if (rateLimit.value) armPauseResume(rateLimit.value.until);
}

/** 用户自己要求恢复，撞上仍在生效的限流会再被记一次暂停 */
async function resumeNow() {
  try {
    const sent = await tauri.syncRateLimitResume();
    if (sent > 0) toast.success(t('settings.sync.rateLimitResumed', { count: sent }));
  } catch (e) {
    toast.error(String(e));
  } finally {
    await reloadRateLimit();
  }
}

const canSync = computed(
  () => appStore.settings.syncSettings && appStore.settings.syncProvider !== 'none',
);

/** Agent 配置同样只在开了自己那把锁、且连着远端时才能推拉 */
const canSyncAgent = computed(
  () => (agentConfig.value?.syncAgent ?? false) && appStore.settings.syncProvider !== 'none',
);

/** 远端清理不需要开同步：这一步就是关掉同步后来收拾残局的 */
const canManageRemote = computed(() => appStore.settings.syncProvider !== 'none');

function setProvider(v: string) {
  appStore.settings.syncProvider = v as SyncProvider;
  save();
}

async function reloadConflicts() {
  try {
    // 两个配置文件的副本都放在 config/ 下，一起列出来，行里写着是谁的
    const [settings, agent] = await Promise.all([
      tauri.syncListSettingsConflicts(),
      tauri.syncListAgentConflicts(),
    ]);
    conflicts.value = [...settings, ...agent].sort((a, b) => b.createdAtSec - a.createdAtSec);
    // 换了一份数据，勾选态按旧 key 留着会指向别的副本
    selectedCopies.value = [];
  } catch (e) {
    console.error('[sync] 冲突副本列表读取失败:', e);
  }
}

function copyKey(c: SettingsConflict): string {
  return c.name;
}

function formatDate(ts: number): string {
  return formatDateTime(ts * 1000, 'full');
}

async function pushSettings() {
  busy.value = 'pushSettings';
  try {
    const report = await tauri.syncPushSettings();
    toast.success(decodeError(report.message));
    if (report.conflictCopy) {
      toast.warning(t('settings.sync.copySaved', { path: report.conflictCopy }));
    }
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = '';
    await reloadConflicts();
    await reloadRateLimit();
  }
}

async function pullSettings() {
  busy.value = 'pullSettings';
  try {
    const report = await tauri.syncPullSettings();
    toast.success(decodeError(report.message));
    // 落地的是另一份 settings.json，主题与语言要重新应用一次
    if (report.changed) {
      await appStore.loadSettings();
    }
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = '';
    await reloadConflicts();
    await reloadRateLimit();
  }
}

async function removeRemoteSettings() {
  const ok = await confirm({
    title: t('settings.sync.removeRemoteTitle'),
    message: t('settings.sync.removeRemoteConfirm'),
    danger: true,
  });
  if (!ok) return;
  busy.value = 'removeRemoteSettings';
  try {
    await tauri.syncDeleteRemoteSettings();
    toast.success(t('settings.sync.removeRemoteDone'));
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = '';
    await reloadConflicts();
    await reloadRateLimit();
  }
}

async function restoreCopy(name: string) {
  const ok = await confirm({
    title: t('settings.sync.restoreTitle'),
    message: t('settings.sync.restoreConfirm'),
    danger: true,
  });
  if (!ok) return;
  try {
    if (name.startsWith('agent.json')) {
      await tauri.syncRestoreAgentConflict(name);
      await reloadAgent();
    } else {
      await tauri.syncRestoreSettingsConflict(name);
      await appStore.loadSettings();
    }
    toast.success(t('settings.sync.restoreDone'));
  } catch (e) {
    toast.error(String(e));
  } finally {
    await reloadConflicts();
  }
}

async function removeCopy(name: string) {
  try {
    if (name.startsWith('agent.json')) await tauri.syncDeleteAgentConflict(name);
    else await tauri.syncDeleteSettingsConflict(name);
    toast.success(t('settings.sync.deleteDone'));
  } catch (e) {
    toast.error(String(e));
  } finally {
    await reloadConflicts();
  }
}

async function removeSelectedCopies() {
  const names = [...selectedCopies.value];
  try {
    for (const name of names) {
      if (name.startsWith('agent.json')) await tauri.syncDeleteAgentConflict(name);
      else await tauri.syncDeleteSettingsConflict(name);
    }
    toast.success(t('settings.sync.deleteDone'));
  } catch (e) {
    toast.error(String(e));
  } finally {
    await reloadConflicts();
  }
}

async function clearCopies() {
  const ok = await confirm({
    title: t('settings.sync.clearTitle'),
    message: t('settings.sync.clearConfirm'),
    danger: true,
  });
  if (!ok) return;
  try {
    const n = (await tauri.syncClearSettingsConflicts()) + (await tauri.syncClearAgentConflicts());
    toast.success(t('settings.sync.clearDone', { count: n }));
  } catch (e) {
    toast.error(String(e));
  } finally {
    await reloadConflicts();
  }
}

async function pushAgent() {
  busy.value = 'pushAgent';
  try {
    const report = await tauri.syncPushAgent();
    toast.success(decodeError(report.message));
    if (report.conflictCopy)
      toast.warning(t('settings.sync.copySaved', { path: report.conflictCopy }));
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = '';
    await reloadConflicts();
    await reloadRateLimit();
  }
}

async function pullAgent() {
  busy.value = 'pullAgent';
  try {
    const report = await tauri.syncPullAgent();
    toast.success(decodeError(report.message));
    // 落地的是另一份 agent.json，本页那两个开关得跟着换
    if (report.changed) {
      await reloadAgent();
    }
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = '';
    await reloadConflicts();
    await reloadRateLimit();
  }
}

async function removeRemoteAgent() {
  const ok = await confirm({
    title: t('settings.sync.removeAgentTitle'),
    message: t('settings.sync.removeAgentConfirm'),
    danger: true,
  });
  if (!ok) return;
  busy.value = 'removeRemoteAgent';
  try {
    await tauri.syncDeleteRemoteAgent();
    toast.success(t('settings.sync.removeAgentDone'));
  } catch (e) {
    toast.error(String(e));
  } finally {
    busy.value = '';
    await reloadConflicts();
    await reloadRateLimit();
  }
}

onMounted(() => {
  void reloadConflicts();
  void reloadRateLimit();
  void reloadAgent();
});
</script>

<template>
  <BaseSettingSection section-id="sync" :title="t('settings.sidebar.sync')">
    <!-- 连接配置 -->
    <BaseSettingCard card-id="sync-connection" :title="t('settings.sidebar.syncConnection')">
      <BaseSettingRow
        :label="t('settings.sync.provider')"
        :hint="t('settings.sync.providerHint')"
        actions
      >
        <template #actions>
          <Select :model-value="provider" @update:model-value="(v: any) => setProvider(v)">
            <SelectTrigger class="h-8 w-[160px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="opt in providerOptions" :key="opt.value" :value="opt.value">
                  {{ t(opt.labelKey) }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </template>
      </BaseSettingRow>

      <!-- provider 的表单。换 provider 要整个重挂，否则上一家的连接测试结果还留在屏上 -->
      <component
        v-if="activeForm"
        :is="activeForm.component"
        :key="provider"
        :block="activeForm.block"
        :endpoint-locked="activeForm.endpointLocked"
      />

      <!-- 无连接配置时 -->
      <template v-else>
        <BaseSettingDivider />
        <BaseSettingRow :hint="t('settings.sync.providerNoneHint')" />
      </template>
    </BaseSettingCard>

    <!-- Agent 配置 -->
    <BaseSettingCard card-id="sync-agent" :title="t('settings.sync.agentCard')">
      <BaseSettingRow
        :label="t('settings.sync.syncAgent')"
        :hint="t('settings.sync.syncAgentHint')"
        actions
      >
        <template #actions>
          <Switch
            :model-value="agentConfig?.syncAgent ?? false"
            @update:model-value="
              (v: boolean) => {
                if (!agentConfig) return;
                agentConfig.syncAgent = v;
                saveAgent();
              }
            "
          />
        </template>
      </BaseSettingRow>

      <BaseSettingDivider />

      <BaseSettingRow
        :label="t('settings.sync.autoPushAgent')"
        :hint="t('settings.sync.autoPushAgentHint')"
        actions
      >
        <template #actions>
          <Switch
            :model-value="agentConfig?.autoPushAgent ?? false"
            @update:model-value="
              (v: boolean) => {
                if (!agentConfig) return;
                agentConfig.autoPushAgent = v;
                saveAgent();
              }
            "
          />
        </template>
      </BaseSettingRow>

      <BaseSettingDivider />

      <BaseSettingRow
        :label="t('settings.sync.agentTransfer')"
        :hint="t('settings.sync.agentTransferHint')"
        actions
      >
        <template #actions>
          <div class="flex items-center gap-2">
            <SettingActionButton
              :label="t('settings.sync.pushAgentBtn')"
              :busy-label="t('settings.sync.pushing')"
              :busy="busy === 'pushAgent'"
              :disabled="!canSyncAgent || busy !== ''"
              @click="pushAgent"
            />
            <SettingActionButton
              :label="t('settings.sync.pullAgentBtn')"
              :busy-label="t('settings.sync.pulling')"
              :busy="busy === 'pullAgent'"
              :disabled="!canSyncAgent || busy !== ''"
              @click="pullAgent"
            />
            <SettingActionButton
              :label="t('settings.sync.removeAgentBtn')"
              :busy-label="t('settings.sync.removing')"
              :busy="busy === 'removeRemoteAgent'"
              :disabled="!canManageRemote || busy !== ''"
              @click="removeRemoteAgent"
            />
          </div>
        </template>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 同步内容 -->
    <BaseSettingCard card-id="sync-options" :title="t('settings.sidebar.syncOptions')">
      <!-- 限流暂停只在这里常驻，别处不打扰 -->
      <template v-if="rateLimit">
        <BaseSettingRow
          :label="t('settings.sync.pausedBanner', { time: pauseClock(rateLimit.until) })"
          :hint="t('settings.sync.rateLimited', { time: pauseClock(rateLimit.until) })"
          actions
        >
          <template #actions>
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-3 text-xs"
              :disabled="busy !== ''"
              @click="resumeNow"
            >
              {{ t('settings.sync.resumeBtn') }}
            </Button>
          </template>
        </BaseSettingRow>
        <BaseSettingDivider />
      </template>

      <BaseSettingRow
        :label="t('settings.sync.syncSettings')"
        :hint="t('settings.sync.syncSettingsHint')"
        actions
      >
        <template #actions>
          <Switch
            :model-value="appStore.settings.syncSettings"
            @update:model-value="
              (v: boolean) => {
                appStore.settings.syncSettings = v;
                save();
              }
            "
          />
        </template>
      </BaseSettingRow>

      <BaseSettingDivider />

      <BaseSettingRow
        :label="t('settings.sync.autoPushSettings')"
        :hint="t('settings.sync.autoPushSettingsHint')"
        actions
      >
        <template #actions>
          <Switch
            :model-value="appStore.settings.autoPushSettings"
            @update:model-value="
              (v: boolean) => {
                appStore.settings.autoPushSettings = v;
                save();
              }
            "
          />
        </template>
      </BaseSettingRow>

      <BaseSettingDivider />

      <BaseSettingRow
        :label="t('settings.sync.autoPushProject')"
        :hint="t('settings.sync.autoPushProjectHint')"
        actions
      >
        <template #actions>
          <Switch
            :model-value="appStore.settings.autoPushProject"
            @update:model-value="
              (v: boolean) => {
                appStore.settings.autoPushProject = v;
                save();
              }
            "
          />
        </template>
      </BaseSettingRow>

      <BaseSettingDivider />

      <!-- 推拉 -->
      <BaseSettingRow
        :label="t('settings.sync.transfer')"
        :hint="t('settings.sync.transferHint')"
        actions
      >
        <template #actions>
          <div class="flex items-center gap-2">
            <SettingActionButton
              :label="t('settings.sync.pushBtn')"
              :busy-label="t('settings.sync.pushing')"
              :busy="busy === 'pushSettings'"
              :disabled="!canSync || busy !== ''"
              @click="pushSettings"
            />
            <SettingActionButton
              :label="t('settings.sync.pullBtn')"
              :busy-label="t('settings.sync.pulling')"
              :busy="busy === 'pullSettings'"
              :disabled="!canSync || busy !== ''"
              @click="pullSettings"
            />
            <SettingActionButton
              :label="t('settings.sync.removeRemoteBtn')"
              :busy-label="t('settings.sync.removing')"
              :busy="busy === 'removeRemoteSettings'"
              :disabled="!canManageRemote || busy !== ''"
              @click="removeRemoteSettings"
            />
          </div>
        </template>
      </BaseSettingRow>

      <BaseSettingDivider />

      <!-- 覆盖前留下的副本：标题 -->
      <BaseSettingRow
        :label="t('settings.sync.conflicts')"
        :hint="t('settings.sync.conflictsHint')"
        actions
      >
        <template #actions>
          <Button
            size="sm"
            variant="outline"
            class="h-7 px-3 text-xs"
            :disabled="busy !== ''"
            @click="reloadConflicts"
          >
            {{ t('common.refresh') }}
          </Button>
        </template>
      </BaseSettingRow>

      <!-- 覆盖前留下的副本：列表 -->
      <BaseSettingRow>
        <p v-if="!conflicts.length" class="m-0 text-[11px] text-muted-foreground">
          {{ t('settings.sync.noConflicts') }}
        </p>
        <CheckList
          v-else
          v-model:selected="selectedCopies"
          :items="conflicts"
          :key-of="copyKey"
          :row-height="48"
          :disabled="busy !== ''"
          class="h-[192px]"
        >
          <template #row="{ item }">
            <div class="flex min-w-0 flex-col">
              <span class="truncate font-mono text-xs" :title="item.name">{{ item.name }}</span>
              <span class="text-[11px] text-muted-foreground">
                {{ providerLabel(item.provider) }} · {{ formatDate(item.createdAtSec) }}
              </span>
            </div>
          </template>
          <template #actions="{ item }">
            <Button size="sm" variant="ghost" class="h-6 px-2 text-xs" @click="restoreCopy(item.name)">
              {{ t('common.restore') }}
            </Button>
            <Button size="sm" variant="ghost" class="h-6 px-2 text-xs" @click="removeCopy(item.name)">
              {{ t('common.delete') }}
            </Button>
          </template>
          <template #footer>
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-3 text-xs"
              :disabled="selectedCopies.length === 0"
              @click="removeSelectedCopies"
            >
              {{ t('common.checkList.deleteSelected', { count: selectedCopies.length }) }}
            </Button>
            <Button size="sm" variant="ghost" class="h-7 px-3 text-xs" @click="clearCopies">
              {{ t('common.checkList.clearAll') }}
            </Button>
          </template>
        </CheckList>
      </BaseSettingRow>
    </BaseSettingCard>
  </BaseSettingSection>
</template>
