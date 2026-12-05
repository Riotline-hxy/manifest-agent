// Each page keeps its answers until the user closes the exercise.
export const FLOWS = {
  choice: {
    title: "两难怎么选", pages: [
      { title: "你在什么和什么之间犹豫？", fields: [
        ["left", "一个选项", "比如，周末跟朋友去露营"],
        ["right", "另一个选项", "比如，留在家里休息一天"],
      ] },
      { title: "这一次，你最想照顾什么？", fields: [
        ["value", "我最看重的是", "比如，好久没和他们见面，也想留点独处的时间"],
        ["cost", "还有什么让你犹豫？（选填）", "比如，下周一早上有场重要的汇报"],
      ] },
    ], submit: "摊开看看", result: "我的取舍", note: "比如，这次做决定时，我最看重……",
  },
  wording: {
    title: "这句话怎么说", pages: [
      { title: "你想跟谁说？", fields: [
        ["person", "对方是谁", "比如，一位很熟的同事"],
        ["situation", "发生了什么", "比如，对方连续几个周末请我帮忙值班"],
      ] },
      { title: "最希望对方听懂哪一句？", fields: [
        ["message", "先按自己的话写", "比如，这周末我想休息，这次接不了班"],
        ["tone", "你想用什么语气", "比如，温和一点，但把拒绝说清楚", ["平和、直接", "亲近、自然", "礼貌、坚定"]],
      ] },
    ], submit: "试写一版", result: "我想说的话", note: "比如，我更习惯把请求说得直接一点。",
  },
};
