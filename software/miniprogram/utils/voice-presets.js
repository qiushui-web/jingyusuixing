const { voiceManifest } = require('./voice-manifest')

const groupMap = voiceManifest.reduce((map, entry) => {
  if (!map[entry.groupId]) {
    map[entry.groupId] = {
      id: entry.groupId,
      name: entry.groupName,
      desc: entry.groupDesc,
      sampleAudio: entry.sampleAudio,
      sampleLabel: entry.sampleLabel,
      variants: []
    }
  }

  map[entry.groupId].variants.push({
    id: entry.id,
    name: entry.name,
    shortName: entry.shortName || entry.name,
    desc: entry.desc,
    glmVoice: entry.voiceKey,
    voiceKey: entry.voiceKey,
    sampleAudio: entry.sampleAudio,
    legacyVoiceKeys: entry.legacyVoiceKeys || []
  })

  return map
}, {})

const voicePresetGroups = Object.keys(groupMap).map((groupId) => groupMap[groupId])
const voiceOptionList = voicePresetGroups.reduce((list, group) => list.concat(group.variants), [])

function getVoiceOptionById(optionId) {
  return voiceOptionList.find((item) => item.id === optionId) || null
}

function getVoiceOptionByVoiceKey(voiceKey) {
  const selectedVoiceKey = String(voiceKey || '').trim()
  if (!selectedVoiceKey) return null
  return voiceOptionList.find((item) => (
    item.voiceKey === selectedVoiceKey
    || item.glmVoice === selectedVoiceKey
    || (item.legacyVoiceKeys || []).includes(selectedVoiceKey)
  )) || null
}

function resolveVoiceOption(optionId, voiceKey) {
  const byId = getVoiceOptionById(optionId)
  const byVoiceKey = getVoiceOptionByVoiceKey(voiceKey)
  if (byId && (!voiceKey || byId.voiceKey === voiceKey || (byId.legacyVoiceKeys || []).includes(voiceKey))) {
    return byId
  }
  return byVoiceKey || byId || getDefaultVoiceOption()
}

function getDefaultVoiceOption() {
  return getVoiceOptionById('standard-female') || voiceOptionList[0]
}

module.exports = {
  voicePresetGroups,
  voiceOptionList,
  getVoiceOptionById,
  getVoiceOptionByVoiceKey,
  resolveVoiceOption,
  getDefaultVoiceOption
}
