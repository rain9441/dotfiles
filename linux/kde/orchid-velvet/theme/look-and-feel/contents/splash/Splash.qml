// Orchid Velvet splash: faceted pink->purple background, Plasma logo,
// and a pink->purple progress bar that fills as Plasma starts.
import QtQuick
import org.kde.kirigami as Kirigami

Rectangle {
    id: root
    color: "#140a24"

    property int stage
    readonly property int lastStage: 6

    onStageChanged: {
        if (stage == 2) {
            introAnimation.running = true;
        }
    }

    Image {
        anchors.fill: parent
        source: "images/bg.png"
        fillMode: Image.PreserveAspectCrop
        asynchronous: true
    }

    Item {
        id: content
        anchors.fill: parent
        opacity: 0

        Image {
            id: logo
            readonly property real size: Kirigami.Units.gridUnit * 8
            anchors.centerIn: parent
            asynchronous: true
            source: "images/plasma.svgz"
            sourceSize.width: size
            sourceSize.height: size
        }

        Rectangle {
            id: track
            width: Kirigami.Units.gridUnit * 16
            height: 4
            radius: 2
            color: "#26ffffff"
            anchors.horizontalCenter: parent.horizontalCenter
            y: parent.height - (parent.height - logo.y - logo.height) / 2 - height / 2

            Rectangle {
                id: fill
                height: parent.height
                radius: parent.radius
                width: parent.width * Math.min(1, Math.max(0, root.stage) / root.lastStage)
                gradient: Gradient {
                    orientation: Gradient.Horizontal
                    GradientStop { position: 0.0; color: "#e060c0" }
                    GradientStop { position: 0.5; color: "#a04ad6" }
                    GradientStop { position: 1.0; color: "#5a24b0" }
                }
                Behavior on width {
                    NumberAnimation { duration: 450; easing.type: Easing.OutCubic }
                }
            }
        }
    }

    OpacityAnimator {
        id: introAnimation
        running: false
        target: content
        from: 0
        to: 1
        duration: Kirigami.Units.veryLongDuration * 2
        easing.type: Easing.InOutQuad
    }
}
