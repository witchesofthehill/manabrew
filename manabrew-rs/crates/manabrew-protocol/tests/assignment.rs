use manabrew_protocol::game::ManaColor;
use manabrew_protocol::prompts::common::{PaymentAction, PaymentActionKind};
use manabrew_protocol::prompts::pay_mana_cost::PayManaCostOutput;
use serde_json::json;

#[test]
fn same_mana_can_offer_two_distinct_assignments() {
    let choices = json!([
        { "id": "spend-1", "type": "assignMana", "manaId": "mana-1",
          "actualColor": "W", "countedAs": "W", "requirementId": "generic" },
        { "id": "spend-2", "type": "assignMana", "manaId": "mana-1",
          "actualColor": "W", "countedAs": "R", "requirementId": "red" }
    ]);
    let restored: Vec<PaymentAction> = serde_json::from_value(choices.clone()).unwrap();
    assert_eq!(serde_json::to_value(&restored).unwrap(), choices);
    let [
        PaymentAction {
            id: a,
            kind:
                PaymentActionKind::AssignMana {
                    mana_id: first,
                    actual_color: ManaColor::White,
                    counted_as: ManaColor::White,
                    ..
                },
        },
        PaymentAction {
            id: b,
            kind:
                PaymentActionKind::AssignMana {
                    mana_id: second,
                    actual_color: ManaColor::White,
                    counted_as: ManaColor::Red,
                    ..
                },
        },
    ] = restored.as_slice()
    else {
        panic!("distinct authored assignments")
    };
    assert_eq!(first, second);
    assert_ne!(a, b);
    let output: PayManaCostOutput =
        serde_json::from_value(json!({"type": "act", "actionId": b})).unwrap();
    assert!(matches!(output, PayManaCostOutput::Act { action_id } if action_id == *b));
}
