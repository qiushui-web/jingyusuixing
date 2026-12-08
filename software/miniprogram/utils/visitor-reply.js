const pendingReply = '我想一下…'
const unavailableReply = '我现在没能答上来。你可以换个问法，或者等一下再试。'
const referenceLabel = /^(?:[-*•]\s*|[（(【\[]?\d+[）)】\].、]\s*)?[【\[]?(?:来源资料|资料来源|数据来源|信息来源|引用来源|内容来源|参考资料|参考来源|参考文献|来源|出处|引用|发布时间|检索结果|知识片段|知识库命中|模型信息|调试信息|sources?|references?)[】\]]?(?:\s*[：:]|[。.]?$)/i

function cleanVisitorReply(value) {
  const lines = String(value || '')
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]*#{1,6}\s+/gm, '')
    .replace(/\*\*|__/g, '')
    .split('\n')
    .map((line) => line.trim())
  const references = lines.findIndex((line) => /^(?:来源资料|资料来源|参考资料|参考文献|引用来源|sources?|references?)\s*[：:]?$/i.test(line))
  return (references < 0 ? lines : lines.slice(0, references))
    .filter((line) => line && !referenceLabel.test(line) && !/^\[\d+\]\s/.test(line))
    .map((line) => line
      .replace(/^(?:根据|依据|据|按照)(?:我查到的|现有的?|景区的?|官方的?|项目提供的|提供的|相关|公开的?|当前的?|已有的?|随包的?)*(?:资料|文档|知识库|检索结果|参考资料)(?:显示|记载)?[，,:：]\s*/, '')
      .replace(/(?:^|[。！？；]\s*)(?:随包资料没有找到这项信息|没有找到相关资料|知识库(?:中)?(?:没有|暂无)(?:找到)?(?:相关)?(?:资料|信息)|暂无(?:检索结果|命中))[。！]?/g, '这件事我现在还不能确认。')
      .replace(/(^|[。！？；]\s*)(?:天气来源|信息来源|资料来源|来源资料|数据来源|来源|出处|参考资料|发布时间|检索结果|知识库命中|模型信息)(?:为|是|[：:])[^。！？]*(?:。|$)/g, '$1')
      .replace(/^\s*(?:地图入口|详情链接|高德入口|百度入口)[：:].*$/, '')
      .replace(/[（(【]\s*(?:来源|出处|参考资料)\s*[：:][^）)】]+[）)】]/g, '')
      .replace(/\[(\d+)\](?!\()/g, '')
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1')
      .replace(/https?:\/\/[^\s，。！？；、]+/g, '')
      .replace(/^\s*[-•]\s+/, '')
      .replace(/\s*→\s*/g, '，再到')
      .trim())
    .filter(Boolean)
    .join('\n')
}

function visitorRecommendationReason(value) {
  return cleanVisitorReply(value).split(/\s*·\s*/).filter((reason) => reason && !/^来源/.test(reason)).join(' · ')
}

module.exports = { pendingReply, unavailableReply, cleanVisitorReply, visitorRecommendationReason }
