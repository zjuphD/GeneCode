import { cloneDeep } from "lodash-es";

export default relaxLabelAngles;

function normalizeAngle(angle) {
  if (angle > Math.PI * 2) {
    return angle - Math.PI * 2;
  } else if (angle < 0) {
    return angle + Math.PI * 2;
  } else {
    return angle;
  }
}

//this pure function allows the labels to spread out around the circle
//and groups overlapping labels together if necessary
function relaxLabelAngles(_labelPoints, spacing, maxradius) {
  // A-EMBED-004: three inputs stop being trustworthy when the circular view is
  // embedded in a small or not-yet-measured container, and each one used to take
  // the whole editor down through the React error boundary:
  //   * a container that reports no size yields a NEGATIVE radius, which makes
  //     `maxradius + 80` smaller than the first label's Y offset — the grouping
  //     branch then dereferenced the still-undefined `lastlabel`;
  //   * an absurd `spacing` (a font measurement from a zero-height box) has the
  //     same effect;
  //   * a label without a finite `angle` lands in the NaN bucket of
  //     `combineLabels`.
  // Sanitize here and skip what cannot be placed on a circle: a label that is
  // merely dropped is a cosmetic loss, a throw is a lost editor.
  const radius = Number.isFinite(maxradius) ? Math.max(0, maxradius) : 0;
  const step = Number.isFinite(spacing) && spacing > 0 ? spacing : 1;
  const points = (Array.isArray(_labelPoints) ? _labelPoints : []).filter(
    (label) =>
      label !== null &&
      typeof label === "object" &&
      Number.isFinite(label.angle)
  );
  const maxLabelsPerQuadrant = Math.floor(radius / step) + 4;
  let labels = cloneDeep(points);
  if (labels.length > maxLabelsPerQuadrant * 4) {
    //group overlapping labels together
    labels = combineLabels(labels, maxLabelsPerQuadrant * 4);
  }
  // labels = labels.sort(sortLabelsByAngle)

  // Sort labels into four quadrants of the screen.
  const totalLength = Math.PI * 2;

  let rightTopLabels = [];
  let rightBottomLabels = [];
  let leftTopLabels = [];
  let leftBottomLabels = [];

  let label;
  for (let i = 0; i < labels.length; i++) {
    label = labels[i];
    label.angle = normalizeAngle(label.angle);
    const labelCenter = label.angle;
    if (labelCenter <= totalLength / 4) {
      rightTopLabels.push(label);
    } else if (
      labelCenter > totalLength / 4 &&
      labelCenter <= totalLength / 2
    ) {
      rightBottomLabels.push(label);
    } else if (
      labelCenter > totalLength / 2 &&
      labelCenter <= (3 * totalLength) / 4
    ) {
      leftBottomLabels.push(label);
    } else {
      leftTopLabels.push(label);
    }
  }

  function repositionAndGroupLabels(labels /* logtrue */) {
    const extraSpaces = Math.max(maxLabelsPerQuadrant - labels.length, 0);
    let lastLabelYPosition = 0 - step / 2; // step to count label height
    let lastlabel;
    return labels
      .map(function (label, idx) {
        if (Math.abs(lastLabelYPosition) > radius + 30) {
          if (lastlabel === undefined) {
            // Nothing to group into yet (a degenerate radius/spacing lands here
            // on the very first label): keep this one instead of crashin
            lastlabel = label;
            return label;
          }
          lastlabel.labelAndSublabels.push(label);
          lastlabel.labelIds[label.id] = true;
          return false;
        }
        lastlabel = label;
        if (label.y < lastLabelYPosition) {
          const naturalSlot = Math.floor(Math.abs(label.y / step));
          if (naturalSlot > extraSpaces) {
            if (idx < naturalSlot && extraSpaces > 0) {
              lastLabelYPosition = label.y;
            }
            label.y = lastLabelYPosition;
          }
          let x = Math.sqrt(Math.max(0, Math.pow(radius, 2) - Math.pow(label.y, 2)));
          if (!x) x = 0;
          label.x = label.x > 0 ? x : -x;
          lastLabelYPosition = label.y - step;
        } else {
          label.y = lastLabelYPosition;
          lastLabelYPosition = label.y - step;
        }
        return label;
      })
      .filter(function (l) {
        return !!l;
      });
  }

  // Scale Right Top Labels
  let labelsToReturn = [];
  rightTopLabels = rightTopLabels.sort(sortLabelsByAngleReverse);
  labelsToReturn = labelsToReturn.concat(
    repositionAndGroupLabels(rightTopLabels, true)
  );

  // Scale Right Bottom Labels
  rightBottomLabels = rightBottomLabels.sort(sortLabelsByAngle);
  labelsToReturn = labelsToReturn.concat(
    flipLabelYs(repositionAndGroupLabels(flipLabelYs(rightBottomLabels)))
  );

  // Scale Left Bottom Labels
  leftBottomLabels = leftBottomLabels.sort(sortLabelsByAngleReverse);
  labelsToReturn = labelsToReturn.concat(
    flipLabelYs(repositionAndGroupLabels(flipLabelYs(leftBottomLabels)))
  );

  // Scale Left Top Labels
  leftTopLabels = leftTopLabels.sort(sortLabelsByAngle);
  labelsToReturn = labelsToReturn.concat(
    repositionAndGroupLabels(leftTopLabels)
  );

  return labelsToReturn;

  function flipLabelYs(labels) {
    return labels.map(function (label) {
      label.y = -label.y;
      return label;
    });
  }
}

// function sortLabelsByHeight(a, b) {
//   return b.innerPoint.y - a.innerPoint.y
// }

function sortLabelsByAngle(a, b) {
  return a.angle - b.angle;
}
function sortLabelsByAngleReverse(b, a) {
  return a.angle - b.angle;
}

//function that groups labels that fall within the same angle together
function combineLabels(labels, numberOfBuckets) {
  const buckets = {};
  Object.keys(labels).forEach(function (key) {
    const label = labels[key];
    const centerAngle = Number.isFinite(label.annotationCenterAngle)
      ? label.annotationCenterAngle
      : label.angle;
    // A label with no angle has no place in a bucket: `Math.floor(NaN)` would
    // bucket every such label together under the key "NaN" (A-EMBED-004).
    if (!Number.isFinite(centerAngle)) return;

    const bucket = Math.floor((centerAngle / 6.29) * numberOfBuckets);
    if (!buckets[bucket]) {
      buckets[bucket] = label;
      if (!Array.isArray(label.labelAndSublabels)) label.labelAndSublabels = [label];
      if (!label.labelIds || typeof label.labelIds !== "object") label.labelIds = { [label.id]: true };
    } else {
      if (!Array.isArray(buckets[bucket].labelAndSublabels)) buckets[bucket].labelAndSublabels = [buckets[bucket]];
      if (!buckets[bucket].labelIds || typeof buckets[bucket].labelIds !== "object") buckets[bucket].labelIds = {};
      buckets[bucket].labelAndSublabels.push(label);
      buckets[bucket].labelIds[label.id] = true;
    }
  });
  const combinedLabels = Object.keys(buckets).map(function (key) {
    return buckets[key];
  });
  return combinedLabels;
}
